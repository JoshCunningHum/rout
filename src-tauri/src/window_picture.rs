//! The picture of a single window on macOS, through ScreenCaptureKit.
//!
//! xcap still uses the older `CGWindowListCreateImage` for this, which gave a see-through picture on
//! macOS 26.

use block2::RcBlock;
use objc2::{AnyThread, rc::Retained};
use objc2_core_graphics::{CGDataProvider, CGImage};
use objc2_foundation::NSError;
use objc2_screen_capture_kit::{
    SCContentFilter, SCScreenshotManager, SCShareableContent, SCStreamConfiguration,
};
use std::{
    sync::mpsc::{Receiver, channel},
    time::Duration,
};
use xcap::image::RgbaImage;

type Result<T> = std::result::Result<T, String>;

/// ScreenCaptureKit answers on another thread.
const ANSWER_TIME: Duration = Duration::from_secs(5);

/// The screenshot call is newer than the rest of ScreenCaptureKit.
pub fn is_supported() -> bool {
    objc2::available!(macos = 14.0)
}

/// In real pixels, without its shadow. Check `is_supported` first.
pub fn capture(id: u32) -> Result<RgbaImage> {
    let content = shareable_content()?;
    // SAFETY: Only reads objects that `content` keeps alive.
    let window = unsafe {
        content
            .windows()
            .iter()
            .find(|window| window.windowID() == id)
    }
    .ok_or("That window isn't open anymore")?;

    let (sender, receiver) = channel();
    let handler = RcBlock::new(move |image: *mut CGImage, error: *mut NSError| {
        // SAFETY: Each is either null or valid during this call.
        let answer = match unsafe { image.as_ref() } {
            Some(image) => pixels_of(image),
            None => Err(message_of(error)),
        };
        let _ = sender.send(answer);
    });

    // SAFETY: Plain setters and a call that copies the handler. All arguments are valid objects.
    unsafe {
        let filter =
            SCContentFilter::initWithDesktopIndependentWindow(SCContentFilter::alloc(), &window);
        let size = filter.contentRect().size;
        let scale = f64::from(filter.pointPixelScale());
        let settings = SCStreamConfiguration::new();
        settings.setWidth((size.width * scale).round() as usize);
        settings.setHeight((size.height * scale).round() as usize);
        settings.setIgnoreShadowsSingleWindow(true);
        settings.setShouldBeOpaque(true);
        settings.setShowsCursor(false);
        SCScreenshotManager::captureImageWithFilter_configuration_completionHandler(
            &filter,
            &settings,
            Some(&handler),
        );
    }
    answer_of(&receiver)
}

fn shareable_content() -> Result<Retained<SCShareableContent>> {
    let (sender, receiver) = channel();
    let handler = RcBlock::new(
        move |content: *mut SCShareableContent, error: *mut NSError| {
            // SAFETY: It is either null or valid, and retained before this call ends.
            let answer = unsafe { Retained::retain(content) }.ok_or_else(|| message_of(error));
            let _ = sender.send(answer);
        },
    );
    // SAFETY: The handler is copied, and matches what the call expects.
    unsafe {
        SCShareableContent::getShareableContentExcludingDesktopWindows_onScreenWindowsOnly_completionHandler(
            true, true, &handler,
        );
    }
    answer_of(&receiver)
}

fn answer_of<T>(receiver: &Receiver<Result<T>>) -> Result<T> {
    receiver
        .recv_timeout(ANSWER_TIME)
        .map_err(|_| "macOS didn't answer in time".to_string())?
}

fn message_of(error: *mut NSError) -> String {
    // SAFETY: macOS gives null or a valid error.
    unsafe { error.as_ref() }.map_or_else(
        || "macOS gave no picture".to_string(),
        |error| error.localizedDescription().to_string(),
    )
}

/// macOS stores blue first, and can add some bytes after each row.
fn pixels_of(image: &CGImage) -> Result<RgbaImage> {
    if CGImage::bits_per_pixel(Some(image)) != 32 {
        return Err("macOS gave a picture in an unknown format".to_string());
    }
    let (width, height) = (CGImage::width(Some(image)), CGImage::height(Some(image)));
    let provider = CGImage::data_provider(Some(image));
    let data = CGDataProvider::data(provider.as_deref())
        .ok_or("The picture has no pixels")?
        .to_vec();

    let mut pixels = Vec::with_capacity(width * height * 4);
    for row in data
        .chunks(CGImage::bytes_per_row(Some(image)).max(1))
        .take(height)
    {
        pixels.extend_from_slice(row.get(..width * 4).ok_or("The picture is incomplete")?);
    }
    for pixel in pixels.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
    }
    RgbaImage::from_raw(width as u32, height as u32, pixels)
        .ok_or_else(|| "The picture is incomplete".to_string())
}
