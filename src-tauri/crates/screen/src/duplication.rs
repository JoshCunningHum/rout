//! Pictures of the screens through Desktop Duplication. Windows keeps the latest picture of each screen on the graphics
//! card, and only the part that is asked for is copied from it. See docs/design/windows-and-screens.md.

use crate::{Rect, Result, text};
use std::{
    sync::{
        LazyLock,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Foundation::HMODULE,
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_UNKNOWN,
            Direct3D11::{
                D3D11_BOX, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
                D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC,
                D3D11_USAGE_DEFAULT, D3D11_USAGE_STAGING, D3D11CreateDevice, ID3D11Device,
                ID3D11DeviceContext, ID3D11Texture2D,
            },
            Dxgi::{
                Common::{
                    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY,
                    DXGI_MODE_ROTATION_UNSPECIFIED,
                },
                CreateDXGIFactory1, DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO, IDXGIAdapter,
                IDXGIAdapter1, IDXGIFactory1, IDXGIOutput, IDXGIOutput1, IDXGIOutputDuplication,
                IDXGIResource,
            },
        },
    },
    core::Interface,
};
use xcap::image::RgbaImage;

/// Windows keeps working on the picture for as long as it's open, so it's closed when nobody asked for this long.
const IDLE_TIME: Duration = Duration::from_secs(5);
/// For the first picture of a screen.
const FIRST_TIME: Duration = Duration::from_millis(500);
/// Opening one that didn't work takes a while, so it isn't tried again for each picture.
const RETRY_TIME: Duration = Duration::from_secs(5);

struct Job {
    /// The whole screen, and the part of it. Both are on the desktop.
    screen: Rect,
    part: Rect,
    reply: Sender<Result<RgbaImage>>,
}

/// A program can only open each screen once, so everyone asks the same thread. It starts with the first picture.
static JOBS: LazyLock<Sender<Job>> = LazyLock::new(|| {
    let (jobs, received) = channel();
    thread::spawn(move || work(&received));
    jobs
});

/// A part of one screen.
pub fn capture(screen: Rect, part: Rect) -> Result<RgbaImage> {
    let (reply, answer) = channel();
    JOBS.send(Job {
        screen,
        part,
        reply,
    })
    .map_err(text)?;
    answer.recv().map_err(text)?
}

enum Seen {
    Open(View),
    Failed(Instant, String),
}

struct Entry {
    screen: Rect,
    used: Instant,
    seen: Seen,
}

fn work(jobs: &Receiver<Job>) {
    let mut entries: Vec<Entry> = Vec::new();
    loop {
        let job = if entries.is_empty() {
            jobs.recv().map_err(RecvTimeoutError::from)
        } else {
            jobs.recv_timeout(IDLE_TIME)
        };
        entries.retain(|entry| entry.used.elapsed() < IDLE_TIME);
        match job {
            Ok(job) => {
                let _ = job.reply.send(picture(&mut entries, job.screen, job.part));
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

fn picture(entries: &mut Vec<Entry>, screen: Rect, part: Rect) -> Result<RgbaImage> {
    let index = match entries.iter().position(|entry| entry.screen == screen) {
        Some(index) => index,
        None => {
            entries.push(Entry {
                screen,
                used: Instant::now(),
                seen: open(screen),
            });
            entries.len() - 1
        }
    };
    let entry = &mut entries[index];
    entry.used = Instant::now();
    if let Seen::Failed(at, _) = &entry.seen
        && at.elapsed() >= RETRY_TIME
    {
        entry.seen = open(screen);
    }
    if let Seen::Open(view) = &mut entry.seen {
        match view.picture(part) {
            Ok(picture) => return Ok(picture),
            // It closes when a game goes full screen, when the size changes, and behind the sign-in screen.
            Err(_) => {
                // Only one can be open, so the old one goes first.
                entry.seen = Seen::Failed(Instant::now(), String::new());
                entry.seen = open(screen);
            }
        }
    }
    let result = match &mut entry.seen {
        Seen::Open(view) => view.picture(part),
        Seen::Failed(_, error) => return Err(error.clone()),
    };
    if let Err(error) = &result {
        entry.seen = Seen::Failed(Instant::now(), error.clone());
    }
    result
}

fn open(screen: Rect) -> Seen {
    match View::open(screen) {
        Ok(view) => Seen::Open(view),
        Err(error) => Seen::Failed(Instant::now(), error),
    }
}

/// One screen.
struct View {
    screen: Rect,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    /// The latest picture, since Windows only gives one when something changed. Nothing before the first.
    latest: Option<ID3D11Texture2D>,
    /// Where the processor can read a part, with its size. Searches mostly look at the same part again.
    readable: Option<(ID3D11Texture2D, u32, u32)>,
}

impl View {
    fn open(screen: Rect) -> Result<Self> {
        let (adapter, output) = output_at(screen)?;
        let (mut device, mut context) = (None, None);
        // SAFETY: The adapter is open, and both results live until this is done.
        unsafe {
            D3D11CreateDevice(
                &adapter.cast::<IDXGIAdapter>().map_err(text)?,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        }
        .map_err(text)?;
        let missing = || "The graphics card gave nothing to work with".to_string();
        let device: ID3D11Device = device.ok_or_else(missing)?;
        // SAFETY: The device is open, and belongs to the same graphics card as the screen.
        let duplication = unsafe { output.DuplicateOutput(&device) }.map_err(text)?;
        // SAFETY: It only reads.
        let rotation = unsafe { duplication.GetDesc() }.Rotation;
        if rotation != DXGI_MODE_ROTATION_IDENTITY && rotation != DXGI_MODE_ROTATION_UNSPECIFIED {
            return Err("The screen is rotated".to_string());
        }
        Ok(Self {
            screen,
            device,
            context: context.ok_or_else(missing)?,
            duplication,
            latest: None,
            readable: None,
        })
    }

    fn picture(&mut self, part: Rect) -> Result<RgbaImage> {
        let start = Instant::now();
        while !self.update(if self.latest.is_some() { 0 } else { 50 })? && self.latest.is_none() {
            if start.elapsed() >= FIRST_TIME {
                return Err("Windows gave no picture of the screen".to_string());
            }
        }
        self.read(part)
    }

    /// Keeps the picture as it is now. False when nothing changed.
    fn update(&mut self, wait_ms: u32) -> Result<bool> {
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource: Option<IDXGIResource> = None;
        // SAFETY: Both results live until this is done.
        let acquired = unsafe {
            self.duplication
                .AcquireNextFrame(wait_ms, &mut info, &mut resource)
        };
        match acquired {
            Err(error) if error.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(false),
            result => result.map_err(text)?,
        }
        // Without a time, only the mouse moved.
        let kept = match resource {
            Some(resource) if info.LastPresentTime != 0 => self.keep(&resource).map(|()| true),
            _ => Ok(false),
        };
        // SAFETY: It was acquired above, and nothing uses its picture after this.
        unsafe { self.duplication.ReleaseFrame() }.map_err(text)?;
        kept
    }

    fn keep(&mut self, resource: &IDXGIResource) -> Result<()> {
        let frame: ID3D11Texture2D = resource.cast().map_err(text)?;
        let size = size_of_texture(&frame);
        if (size.Width as i32, size.Height as i32) != (self.screen.width(), self.screen.height()) {
            return Err("The screen has another size than its picture".to_string());
        }
        if size.Format != DXGI_FORMAT_B8G8R8A8_UNORM {
            return Err("The screen has colors that rout can't read".to_string());
        }
        let latest = match &self.latest {
            Some(latest) => latest,
            None => {
                let texture = self.texture(&D3D11_TEXTURE2D_DESC {
                    Usage: D3D11_USAGE_DEFAULT,
                    BindFlags: 0,
                    CPUAccessFlags: 0,
                    MiscFlags: 0,
                    ..size
                })?;
                self.latest.insert(texture)
            }
        };
        // SAFETY: Both are open, belong to this device, and have the same size and colors.
        unsafe { self.context.CopyResource(latest, &frame) };
        Ok(())
    }

    fn texture(&self, about: &D3D11_TEXTURE2D_DESC) -> Result<ID3D11Texture2D> {
        let mut texture = None;
        // SAFETY: Everything lives until this is done.
        unsafe { self.device.CreateTexture2D(about, None, Some(&mut texture)) }.map_err(text)?;
        texture.ok_or_else(|| "The graphics card has no room for the picture".to_string())
    }

    fn read(&mut self, part: Rect) -> Result<RgbaImage> {
        let whole = self.screen.moved(-self.screen.left, -self.screen.top);
        let part = part.moved(-self.screen.left, -self.screen.top);
        // The graphics card doesn't check this.
        if part.shared(&whole) != Some(part) {
            return Err("The region isn't on the screen".to_string());
        }
        let latest = self.latest.clone().ok_or("There is no picture yet")?;
        let (width, height) = (part.width() as u32, part.height() as u32);
        let readable = match &self.readable {
            Some((texture, w, h)) if (*w, *h) == (width, height) => texture.clone(),
            _ => {
                let texture = self.texture(&D3D11_TEXTURE2D_DESC {
                    Width: width,
                    Height: height,
                    Usage: D3D11_USAGE_STAGING,
                    BindFlags: 0,
                    CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                    MiscFlags: 0,
                    ..size_of_texture(&latest)
                })?;
                self.readable = Some((texture.clone(), width, height));
                texture
            }
        };
        let source = D3D11_BOX {
            left: part.left as u32,
            top: part.top as u32,
            front: 0,
            right: part.right as u32,
            bottom: part.bottom as u32,
            back: 1,
        };
        let row = width as usize * 4;
        let mut pixels = Vec::with_capacity(row * height as usize);
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        // SAFETY: The part is inside of the picture, and as large as what it's copied to. Each row that is read has
        // `width` pixels of four bytes, and isn't used after `Unmap`.
        unsafe {
            self.context
                .CopySubresourceRegion(&readable, 0, 0, 0, 0, &latest, 0, Some(&source));
            self.context
                .Map(&readable, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(text)?;
            for y in 0..height as usize {
                let start = mapped.pData.cast::<u8>().add(y * mapped.RowPitch as usize);
                pixels.extend_from_slice(std::slice::from_raw_parts(start, row));
            }
            self.context.Unmap(&readable, 0);
        }
        // From blue, green and red.
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
            pixel[3] = 255;
        }
        RgbaImage::from_raw(width, height, pixels)
            .ok_or_else(|| "The screen gave a picture of another size".to_string())
    }
}

fn size_of_texture(texture: &ID3D11Texture2D) -> D3D11_TEXTURE2D_DESC {
    let mut about = D3D11_TEXTURE2D_DESC::default();
    // SAFETY: It only writes to `about`, which lives until this is done.
    unsafe { texture.GetDesc(&mut about) };
    about
}

/// The screen with this place on the desktop, and the graphics card it's connected to.
fn output_at(screen: Rect) -> Result<(IDXGIAdapter1, IDXGIOutput1)> {
    // SAFETY: Everything here only asks, and each number that isn't there gives an error.
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1().map_err(text)?;
        let adapters = (0..).map_while(|index| factory.EnumAdapters1(index).ok());
        for adapter in adapters {
            let outputs = (0..).map_while(|index| adapter.EnumOutputs(index).ok());
            for output in outputs {
                let output: IDXGIOutput = output;
                let place = output.GetDesc().map_err(text)?.DesktopCoordinates;
                let place = Rect {
                    left: place.left,
                    top: place.top,
                    right: place.right,
                    bottom: place.bottom,
                };
                if place == screen {
                    return Ok((adapter, output.cast().map_err(text)?));
                }
            }
        }
    }
    Err("No graphics card has this screen".to_string())
}
