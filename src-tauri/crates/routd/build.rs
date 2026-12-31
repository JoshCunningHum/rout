use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=models");
    for model in ["PP-OCRv6_det_tiny.onnx", "en_PP-OCRv5_rec_mobile.onnx"] {
        if !Path::new("models").join(model).exists() {
            println!("cargo:error=The text models are missing. Download them with `just models`");
            return;
        }
    }
}
