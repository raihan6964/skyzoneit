import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "@/lib/error";

// PostgREST returns at most 1000 rows per request by default, so paginate
// instead of silently missing rows on large review lists.
const READ_PAGE_SIZE = 500;
const INSERT_BATCH = 50;
const DELETE_URL_BUDGET = 6000; // stay well under proxy URL length limits
const CONCURRENCY = 3;

export async function fetchTaskTextReviews(
  admin: SupabaseClient,
  taskId: string,
  options: { onlyUsed?: boolean } = {}
): Promise<string[]> {
  const reviews: string[] = [];
  for (let from = 0; ; from += READ_PAGE_SIZE) {
    let query = admin
      .from("task_text_reviews")
      .select("review")
      .eq("task_id", taskId);
    if (options.onlyUsed) query = query.not("used_at", "is", null);

    const { data, error } = await query.range(from, from + READ_PAGE_SIZE - 1);
    if (error) {
      console.error("task_text_reviews read failed:", error.message);
      throw new ApiError(`Could not load review list: ${error.message}`, 502);
    }
    const rows = data ?? [];
    for (const row of rows) reviews.push(row.review);
    if (rows.length < READ_PAGE_SIZE) break;
  }
  return reviews;
}

function chunkInserts(reviews: string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < reviews.length; i += INSERT_BATCH) {
    chunks.push(reviews.slice(i, i + INSERT_BATCH));
  }
  return chunks;
}

// PostgREST puts `.in()` values in the query string; Bangla text expands ~9x
// when URL-encoded, so chunk by encoded size rather than row count.
function chunkDeletes(reviews: string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const review of reviews) {
    const encodedSize = encodeURIComponent(review).length + 3;
    if (current.length > 0 && size + encodedSize > DELETE_URL_BUDGET) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(review);
    size += encodedSize;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function runInBatches<T>(
  items: T[],
  worker: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    await Promise.all(items.slice(i, i + CONCURRENCY).map(worker));
  }
}

// Keep task_text_reviews in sync with the admin's raw text_reviews list:
// insert rows for newly added reviews (never touching existing rows so
// used_at survives), and delete rows for reviews removed from the list.
export async function syncTextReviewPool(
  admin: SupabaseClient,
  taskId: string,
  reviews: string[]
) {
  // Dedupe defensively (parseTextReviews already does) so the primary key
  // (task_id, review) can never be violated by repeated lines.
  const next = new Set(reviews);
  const existing = new Set(await fetchTaskTextReviews(admin, taskId));

  const toInsert = [...next].filter((review) => !existing.has(review));
  await runInBatches(chunkInserts(toInsert), async (chunk) => {
    const { error } = await admin
      .from("task_text_reviews")
      .upsert(
        chunk.map((review) => ({ task_id: taskId, review })),
        { onConflict: "task_id,review", ignoreDuplicates: true }
      );
    if (error) {
      console.error("task_text_reviews insert failed:", error.message);
      throw new ApiError(`Could not save review list: ${error.message}`, 502);
    }
  });

  const toDelete = [...existing].filter((review) => !next.has(review));
  await runInBatches(chunkDeletes(toDelete), async (chunk) => {
    const { error } = await admin
      .from("task_text_reviews")
      .delete()
      .eq("task_id", taskId)
      .in("review", chunk);
    if (error) {
      console.error("task_text_reviews delete failed:", error.message);
      throw new ApiError(`Could not update review list: ${error.message}`, 502);
    }
  });
}
