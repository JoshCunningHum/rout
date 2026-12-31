/// Four bytes per pixel. The last one is always 255, so comparing whole pixels compares only their colors.
#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    width: usize,
    height: usize,
    pixels: Vec<u8>,
}

/// In pixels, from the corner of a picture.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Area {
    pub left: usize,
    pub top: usize,
    pub width: usize,
    pub height: usize,
}

impl Picture {
    /// The order of the colors doesn't matter, as long as it's the same everywhere. None when the size
    /// doesn't fit the pixels, or when there are none.
    pub fn new(width: usize, height: usize, mut pixels: Vec<u8>) -> Option<Self> {
        let size = width.checked_mul(height)?.checked_mul(4)?;
        if size == 0 || size != pixels.len() {
            return None;
        }
        for alpha in pixels.iter_mut().skip(3).step_by(4) {
            *alpha = 255;
        }
        Some(Self {
            width,
            height,
            pixels,
        })
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }

    /// None when the area is empty or not entirely inside.
    pub fn cut(&self, area: Area) -> Option<Self> {
        let right = area.left.checked_add(area.width)?;
        let bottom = area.top.checked_add(area.height)?;
        if right > self.width || bottom > self.height {
            return None;
        }
        let pixels = (area.top..bottom)
            .flat_map(|y| {
                &self.pixels[(y * self.width + area.left) * 4..(y * self.width + right) * 4]
            })
            .copied()
            .collect();
        Self::new(area.width, area.height, pixels)
    }
}
