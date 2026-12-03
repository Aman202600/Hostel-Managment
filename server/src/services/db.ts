import mongoose, { ClientSession } from 'mongoose';

function isTransactionUnsupportedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const mongoErr = err as Error & { code?: number; codeName?: string };
  if (mongoErr.code === 20 || mongoErr.codeName === 'IllegalOperation') {
    return true;
  }
  return /Transaction numbers are only allowed on a replica set/i.test(err.message);
}

export function sessionOpts(session?: ClientSession): { session?: ClientSession } {
  return session ? { session } : {};
}

/**
 * Executes a multi-document database operation inside a MongoDB transaction when
 * supported (Atlas replica sets / sharded clusters). Falls back cleanly on
 * standalone local/test MongoDB instances without replica sets.
 */
export async function runInTransaction<T>(
  work: (session?: ClientSession) => Promise<T>
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      return await work(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}
