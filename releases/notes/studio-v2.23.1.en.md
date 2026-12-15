# studio-v2.23.1

**Live view display fixes, in both NH Studio and NH Pocket (APK included).**

## Live view (NH Studio, NH Pocket)

- The IMU panels' numbers (accelerometer, gyroscope, magnetometer) keep a fixed width: a value gaining a minus sign or a digit no longer wraps the line and unwraps it again, which made the panels jump in height.
- fps is labelled apart, "Device 0.0 fps · Render 120 fps", so the 120 of "0.0 / 120.0" is not read as a target (it is how often the view draws).

Pairs with NH Desktop v1.25.1 (the same fixes, plus the battery estimate shown inline).
