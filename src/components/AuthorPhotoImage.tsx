'use client';

import type { ImgHTMLAttributes } from 'react';
import RawImage from '@/components/RawImage';

interface AuthorPhotoImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError'> {
  hideContainerOnError?: boolean;
}

export default function AuthorPhotoImage({ hideContainerOnError = false, ...props }: AuthorPhotoImageProps) {
  return (
    <RawImage
      {...props}
      onError={(event) => {
        if (hideContainerOnError && event.currentTarget.parentElement) {
          event.currentTarget.parentElement.style.display = 'none';
        } else {
          event.currentTarget.style.display = 'none';
        }
      }}
    />
  );
}
