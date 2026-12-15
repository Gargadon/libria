fn main() {
    // NDK r27 defaults to 4 KiB ELF segments. Apply to the Android cdylib
    // for both direct Gradle builds and builds launched by the Tauri CLI.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,max-page-size=16384");
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,common-page-size=16384");
    }
    println!("cargo:rerun-if-changed=../package.json");
    // Development and unit tests do not need the packaged PDF runtime.
    // Keep the resource directory valid on a fresh checkout before preparation.
    if std::env::var("PROFILE").as_deref() == Ok("debug") {
        let root =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../build/tauri-resources");
        std::fs::create_dir_all(root).expect("No se pudo crear el directorio de recursos");
    }
    tauri_build::build();
}
