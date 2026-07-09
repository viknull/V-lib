import { ApiError } from '@/libs/apiResponse';
import { AdminStorageError } from '@/services/adminStorageService';

export function rethrowAdminStorageError(error: unknown): never {
  if (error instanceof AdminStorageError) {
    throw new ApiError(error.message, error.status);
  }
  throw error;
}
