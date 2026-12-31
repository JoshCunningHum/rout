//! Finds images and text in pictures of the screen. See docs/design/detection.md.

pub mod image;
mod picture;
pub mod text;

pub use picture::{Area, Picture};
