import { onTheBike } from "../pieces/2026-11-on-the-bike/Piece";
import { sampleRide } from "../pieces/2026-11-sample-ride/Piece";
import { theDescent } from "../pieces/2026-11-the-descent/Piece";
import { fiveBikes } from "../pieces/2026-12-five-bikes/Piece";
import { whatFasterCost } from "../pieces/2026-12-what-faster-cost/Piece";
import { zeroMissed } from "../pieces/2026-12-zero-missed/Piece";

/**
 * Every piece's compositions, registered for Studio and the renderer. A new piece adds one import
 * and one line here (docs/infographics.md §7).
 */
export function Root() {
  return (
    <>
      {sampleRide}
      {theDescent}
      {onTheBike}
      {whatFasterCost}
      {fiveBikes}
      {zeroMissed}
    </>
  );
}
