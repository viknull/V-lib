// Полифилы для браузерных API в серверной среде
import { DOMParser as XmlDomDOMParser } from '@xmldom/xmldom';
import { Blob } from 'buffer';

if (typeof globalThis.DOMParser === 'undefined') {
  globalThis.DOMParser = XmlDomDOMParser;
}

if (!globalThis.URL.createObjectURL) {
  // @ts-ignore - полифилл для createObjectURL
  globalThis.URL.createObjectURL = (blob: Blob) => {
    return `data:${blob.type || 'application/octet-stream'};base64,${(blob as any).toString('base64')}`;
  };
}

// Экспортируем пустой объект для импорта
export {};
