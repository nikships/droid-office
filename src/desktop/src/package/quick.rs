//! Draw Quick Send's Dock tile, including the faint rotor left behind while
//! the full-size copy lifts away, directly in the same AppKit bitmap contexts.
use crate::{QUICK, place_bundle, run};
use objc2::AnyThread;
use objc2_app_kit::{
    NSBezierPath, NSBitmapImageFileType, NSBitmapImageRep, NSColor, NSCompositingOperation,
    NSDeviceRGBColorSpace, NSGraphicsContext, NSImage,
};
use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};
use std::{fs, io, path::Path, process::Command};

fn tile(rotor: &NSImage, pixels: isize, lifted: bool) -> io::Result<Vec<u8>> {
    // SAFETY: nil planes ask AppKit to own backing storage. Four interleaved
    // 8-bit channels match device RGB plus alpha. Zero selects default strides.
    let bitmap=unsafe{
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(),std::ptr::null_mut(),pixels,pixels,8,4,true,false,NSDeviceRGBColorSpace,0,0)
    }.ok_or_else(||io::Error::other("Could not allocate Quick Send icon bitmap"))?;
    let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)
        .ok_or_else(|| io::Error::other("Could not draw Quick Send icon"))?;
    NSGraphicsContext::setCurrentContext(Some(&context));
    let factor = pixels as f64 / 1024.;
    let rect = |x, y, w, h| {
        NSRect::new(
            NSPoint::new(x * factor, y * factor),
            NSSize::new(w * factor, h * factor),
        )
    };
    let plate = NSBezierPath::bezierPathWithRoundedRect_xRadius_yRadius(
        rect(100., 100., 824., 824.),
        186. * factor,
        186. * factor,
    );
    NSColor::colorWithSRGBRed_green_blue_alpha(0.04, 0.04, 0.04, 1.).setFill();
    plate.fill();
    NSGraphicsContext::saveGraphicsState_class();
    plate.addClip();
    NSColor::whiteColor()
        .colorWithAlphaComponent(0.14)
        .setStroke();
    plate.setLineWidth(16. * factor);
    plate.stroke();
    NSGraphicsContext::restoreGraphicsState_class();
    NSColor::colorWithSRGBRed_green_blue_alpha(0.937, 0.435, 0.18, 1.).setFill();
    for row in 0..5 {
        let radius = 21. - 3.5 * f64::from(row);
        let count = 7 - row;
        for col in 0..count {
            let x = 512. + (f64::from(col) - f64::from(count - 1) / 2.) * 58.;
            let y = 350. - f64::from(row) * 42.;
            NSBezierPath::bezierPathWithOvalInRect(rect(
                x - radius,
                y - radius,
                radius * 2.,
                radius * 2.,
            ))
            .fill();
        }
    }
    let height = 640.;
    let width = height * rotor.size().width / rotor.size().height;
    rotor.drawInRect_fromRect_operation_fraction(
        rect((1024. - width) / 2., 320., width, height),
        NSRect::default(),
        NSCompositingOperation::SourceOver,
        if lifted { 0.1 } else { 1. },
    );
    NSGraphicsContext::setCurrentContext(None);
    // SAFETY: no custom encoding properties are passed.
    let png = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }
    .ok_or_else(|| io::Error::other("Could not encode Quick Send icon"))?;
    Ok(png.to_vec())
}

pub fn build() -> io::Result<()> {
    let base = Path::new("native/quick-send");
    let output = base.join("build");
    fs::create_dir_all(&output)?;
    let work = tempfile::tempdir_in(&output)?;
    let app = work.path().join(QUICK);
    let contents = app.join("Contents");
    let resources = contents.join("Resources");
    let set = work.path().join("QuickSend.iconset");
    fs::create_dir_all(contents.join("MacOS"))?;
    fs::create_dir(&resources)?;
    fs::create_dir(&set)?;
    fs::copy(base.join("Info.plist"), contents.join("Info.plist"))?;
    fs::copy(
        "src/desktop/target/release/quick-send",
        contents.join("MacOS/Droid Quick Send"),
    )?;
    let svg = resources.join("Rotor.svg");
    fs::copy("skills/whiteboard-guide/assets/rotor-white.svg", &svg)?;
    let image = NSImage::initWithContentsOfFile(
        NSImage::alloc(),
        &NSString::from_str(&svg.to_string_lossy()),
    )
    .filter(|i| i.size().height > 0.)
    .ok_or_else(|| io::Error::other("Cannot read Rotor.svg"))?;
    fs::write(resources.join("Lifted.png"), tile(&image, 512, true)?)?;
    for size in [16, 32, 128, 256, 512] {
        for (scale, suffix) in [(1, ""), (2, "@2x")] {
            let name = format!("icon_{size}x{size}{suffix}.png");
            fs::write(set.join(name), tile(&image, size * scale, false)?)?;
        }
    }
    run(Command::new("/usr/bin/iconutil")
        .args(["-c", "icns"])
        .arg(set)
        .arg("-o")
        .arg(resources.join("QuickSend.icns")))?;
    run(Command::new("/usr/bin/codesign")
        .args([
            "--force",
            "--sign",
            "-",
            "--options",
            "runtime",
            "--entitlements",
        ])
        .arg(base.join("entitlements.plist"))
        .arg(&app))?;
    run(Command::new("/usr/bin/codesign")
        .args(["--verify", "--strict"])
        .arg(&app))?;
    place_bundle(&work, &app, &output.join(QUICK))
}
