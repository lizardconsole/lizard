import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { getRecordComment, deleteRecordComment } from "@/lib/metadata/store";
import { tableBus } from "@/lib/table-bus";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";

type Params = ParamsProps<IdParams>;

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const { id } = await params;
    const comment = await getRecordComment(id);
    if (comment === null) return ok({ deleted: true });
    if (comment.authorId !== user.id && !user.isAdmin) {
      throw new AuthError("You can only delete your own comments", 403);
    }
    await deleteRecordComment(id);
    tableBus.publishComment(comment, { type: "comment", action: "delete", commentId: id });
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
