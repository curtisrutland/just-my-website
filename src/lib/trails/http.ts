import { errorResponse } from "@/lib/http/errors";
import { TrailError } from "./repo";

/** Run a trails write, mapping a refused write (`TrailError`) to its 400/404/409 error envelope. */
export async function trailWrite(write: () => Promise<Response>): Promise<Response> {
  try {
    return await write();
  } catch (e) {
    if (e instanceof TrailError) {
      const code = e.status === 400 ? "validation_error" : e.status === 404 ? "not_found" : "conflict";
      return errorResponse(e.status, code, e.message);
    }
    throw e;
  }
}
