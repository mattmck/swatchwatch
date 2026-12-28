const DEADLOCK_ATTEMPTS = 3;

/**
 * Logging a mani, and the event a move to the wishlist or the archive writes, lock the inventory row and
 * then the shade; moving a private polish to the catalog's, the undo of a scan and the admin merge lock them
 * the other way round. Postgres ends one of the two (40P01) with nothing changed, so it starts again.
 */
export async function retryDeadlocks<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== "40P01" || attempt === DEADLOCK_ATTEMPTS) throw error;
    }
  }
}
