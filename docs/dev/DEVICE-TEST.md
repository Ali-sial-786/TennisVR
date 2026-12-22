# Device test: ten checks on a Quest 3 (about 20 minutes)

Nobody has tried this build in a headset yet. Please do these ten things in
order and tell us what you saw. After the session, the landing page shows a
**Your last session** report with a code and a **GRAPHICS** line under
*Details for support*: send us both (a photo of the page is fine). In the
headset the same report is under B / Y › Help › Your session › Details.
"Read out" means: tell us that line or number. (Menu paths below start
from the menu B / Y opens.)

1. **First start.** Open the game in Quest Browser and press Enter VR. It
   should be smooth from the first second (it now starts at Balanced, 72 Hz).
   Read out: the GRAPHICS line after this session (it starts with "B").
2. **Picture quality.** Look at the court lines and the net cord far away. Are
   the edges smooth or jagged and shimmering? Read out: the "MSAA" part of the
   GRAPHICS line ("MSAA 4 on tile", "MSAA 4 on tile (forced)" or "MSAA 4 blit
   (no extension)").
3. **Moving with the stick.** Push the left stick (right stick if you play
   left-handed) while watching the ball cross the court: forward should take
   you toward the net and sideways along the baseline. Is the speed fine, too
   slow, too fast? Any queasiness when you start or stop? (B / Y › Settings ›
   Controls › Move toward: Court, Head or Hand; B / Y › Settings › Controls ›
   Movement & comfort › Move speed goes up to 160 %.)
4. **Being carried (Auto-move).** On Easy, B / Y › Auto-move: pick
   "On (glide)" (not "On (blink)", the default) for five points. The game slides you to the ball: the edges
   of the view darken, with a faint grid in the dark part. Did any of it make
   you uneasy? Then try a step toward a wide ball while it carries you: you
   should end up beside the ball, not on top of it.
5. **Your real room.** Play 15-20 points moving about as you like. Between
   points a yellow ring with an arrow may appear on your floor with "Step back
   to the middle of your space": walk onto it. Did it ever come up in the
   middle of a rally (it must not)? Did you meet the Guardian wall?
6. **Racket angle.** Hold the racket as you would hold a real one. Does it
   look tilted the wrong way? Try B / Y › Settings › Racket setup › Align to
   my hand once (hold the racket upright, strings facing the far wall, pull
   the trigger). Read out:
   the tilt and roll it shows, and whether it said "at the limit".
7. **Feel.** Hit some balls in the middle of the strings and some off the
   frame. Can you feel each hit? Can you tell a clean hit from a frame hit?
   Do you feel the tick when the ball leaves your hand on a serve, and the
   menu clicks?
8. **Pause button.** In the middle of a rally, tap B / Y quickly: nothing
   should happen (after the point, once, a note says "Hold B / Y for the
   menu"). Hold it for a moment: the menu opens. Between points a tap
   opens it. Did it ever open by accident?
9. **Headset off.** In the middle of a match, take the headset off for ten
   seconds: the sound should stop. Put it back on: "Ready…", then play goes on.
10. **The report.** After about 20 minutes, end the session and send the
    landing page's report and GRAPHICS line. We will read in particular: the
    swing speeds at contact ("swing.contactSpeed"), whether the headset gives
    controller velocities ("xr.poseVelocity"), how often the room ring came up
    ("room.marker") and any "Floor looks off" note you saw.

If anything else looked wrong (the racket jumping, the world sliding, the
picture stuttering), tell us when it happened, as precisely as you can.

**Optional, last:** if check 2 said "(forced)" and you have a few minutes
left, play one point with `?msaa=blit` added to the page's address (three's
own MSAA path, for comparison) and tell us if anything looks or runs
differently. (`?msaa=off` turns MSAA off, `?msaa=tile` forces the tile path.)
