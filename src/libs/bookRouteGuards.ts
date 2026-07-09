import { ApiError, readRouteParams } from '@/libs/apiResponse';
import { bookService } from '@/services/bookService';
import { materialService } from '@/services/materialService';
import type { Book, BookMaterial } from '@/types';

type RouteContext<TParams extends Record<string, string>> = {
  params?: Promise<TParams>;
};

type BookWithId = Book & { id: number };

export type BookRouteParams = { id: string };
export type BookMaterialRouteParams = BookRouteParams & { materialId: string };

export async function readRequiredBook<TParams extends BookRouteParams>(
  context: RouteContext<TParams>,
): Promise<{ params: TParams; book: BookWithId; bookId: number }> {
  const params = await readRouteParams(context);
  const book = bookService.findByIdOrMd5(params.id);
  if (!book?.id) {
    throw new ApiError('Book not found', 404);
  }

  return { params, book: book as BookWithId, bookId: book.id };
}

export async function readRequiredBookMaterial<TParams extends BookMaterialRouteParams>(
  context: RouteContext<TParams>,
): Promise<{
  params: TParams;
  book: BookWithId;
  bookId: number;
  material: BookMaterial;
  materialId: number;
}> {
  const { params, book, bookId } = await readRequiredBook(context);
  const materialId = Number(params.materialId);
  const material = Number.isInteger(materialId)
    ? materialService.getById(materialId)
    : null;
  if (!material || material.bookId !== bookId) {
    throw new ApiError('Material not found', 404);
  }

  return { params, book, bookId, material, materialId };
}
