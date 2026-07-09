'use client';

/* eslint-disable @next/next/no-img-element */

import { forwardRef, type ImgHTMLAttributes } from 'react';

const RawImage = forwardRef<HTMLImageElement, ImgHTMLAttributes<HTMLImageElement>>(
  function RawImage({ alt = '', ...props }, ref) {
    return <img ref={ref} alt={alt} {...props} />;
  },
);

export default RawImage;
