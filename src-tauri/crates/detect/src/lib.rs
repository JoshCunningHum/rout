//! Finds images, text and colors in pictures of the screen. See docs/design/detection.md.

pub mod image;
mod picture;
pub mod pixel;
pub mod text;

pub use picture::{Area, Picture};
