'use client';

import { useEffect, useState } from 'react';
import { BookMaterial, MaterialType } from '@/types';
import {
  MdAttachFile,
  MdImage,
  MdAudiotrack,
  MdVideocam,
  MdLink,
  MdDownload,
  MdClose,
} from 'react-icons/md';

interface MaterialNotificationProps {
  material: BookMaterial;
  bookId: number;
  onDismiss: () => void;
}

const TYPE_ICON: Record<MaterialType, React.ReactNode> = {
  file: <MdAttachFile size={18} />,
  image: <MdImage size={18} />,
  audio: <MdAudiotrack size={18} />,
  video: <MdVideocam size={18} />,
  link: <MdLink size={18} />,
};

export default function MaterialNotification({ material, bookId, onDismiss }: MaterialNotificationProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Slide-in on mount
    const t = setTimeout(() => setVisible(true), 10);
    return () => clearTimeout(t);
  }, []);

  const handleDismiss = () => {
    setVisible(false);
    setTimeout(onDismiss, 300);
  };

  const fileUrl = `/api/books/${bookId}/materials/${material.id}/file`;

  return (
    <div
      className={`flex items-center gap-3 bg-base-100 border border-base-300 shadow-lg rounded-lg px-4 py-3 max-w-sm transition-all duration-300 ${
        visible ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
      }`}
    >
      <span className="text-base-content/60 shrink-0">{TYPE_ICON[material.type]}</span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium leading-tight truncate">{material.title}</div>
        {material.description && (
          <div className="text-xs text-base-content/50 truncate">{material.description}</div>
        )}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {material.type === 'link' && material.url ? (
          <a
            href={material.url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-xs btn-ghost"
            title="Открыть"
            onClick={handleDismiss}
          >
            <MdLink size={14} />
          </a>
        ) : material.filePath ? (
          <a
            href={fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-xs btn-ghost"
            title="Открыть"
            download={material.originalFilename}
            onClick={handleDismiss}
          >
            <MdDownload size={14} />
          </a>
        ) : null}
        <button className="btn btn-xs btn-ghost" onClick={handleDismiss} title="Закрыть">
          <MdClose size={14} />
        </button>
      </div>
    </div>
  );
}
