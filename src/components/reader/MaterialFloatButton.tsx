'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { BookMaterial, MaterialType } from '@/types';
import {
  MdAttachFile, MdImage, MdAudiotrack, MdVideocam, MdLink,
  MdDownload, MdOpenInNew, MdClose, MdChevronLeft, MdChevronRight,
  MdPlayArrow, MdPause, MdVolumeUp, MdVolumeOff, MdVolumeDown,
} from 'react-icons/md';
import RawImage from '@/components/RawImage';

interface Props {
  /** Материалы, триггернувшиеся на текущей позиции (активные уведомления) */
  materials: BookMaterial[];
  /** Все материалы книги — нужны чтобы кнопка оставалась видимой во время воспроизведения */
  allMaterials: BookMaterial[];
  bookId: number;
}

const TYPE_ICON: Record<MaterialType, React.ReactNode> = {
  file:  <MdAttachFile size={22} />,
  image: <MdImage      size={22} />,
  audio: <MdAudiotrack size={22} />,
  video: <MdVideocam   size={22} />,
  link:  <MdLink       size={22} />,
};

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function MaterialFloatButton({ materials, allMaterials, bookId }: Props) {
  const [open, setOpen]   = useState(false);
  const [index, setIndex] = useState(0);

  // ── Audio state ──────────────────────────────────────────────────────────
  const audioRef              = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId]         = useState<number | null>(null);
  const [isPlaying, setIsPlaying]         = useState(false);
  const [currentTime, setCurrentTime]     = useState(0);
  const [duration, setDuration]           = useState(0);
  const [volume, setVolume]               = useState(1);
  const [muted, setMuted]                 = useState(false);
  // Seek drag state — визуально показываем позицию без прыжков аудио
  const [seekValue, setSeekValue]         = useState<number | null>(null);
  const wasPlayingRef                     = useRef(false);

  // Создаём Audio-объект один раз — живёт пока компонент смонтирован
  useEffect(() => {
    const audio = new Audio();
    audio.volume = 1;

    const onTimeUpdate   = () => setCurrentTime(audio.currentTime);
    const onDuration     = () => setDuration(audio.duration);
    const onEnded        = () => setIsPlaying(false);
    const onPlay         = () => setIsPlaying(true);
    const onPause        = () => setIsPlaying(false);

    audio.addEventListener('timeupdate',      onTimeUpdate);
    audio.addEventListener('durationchange',  onDuration);
    audio.addEventListener('ended',           onEnded);
    audio.addEventListener('play',            onPlay);
    audio.addEventListener('pause',           onPause);

    audioRef.current = audio;

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate',      onTimeUpdate);
      audio.removeEventListener('durationchange',  onDuration);
      audio.removeEventListener('ended',           onEnded);
      audio.removeEventListener('play',            onPlay);
      audio.removeEventListener('pause',           onPause);
      audio.src = '';
    };
  }, []);

  // ── Helpers ───────────────────────────────────────────────────────────────
  const getFileUrl = useCallback((materialId: number) =>
    `/api/books/${bookId}/materials/${materialId}/file`, [bookId]);

  const startAudio = useCallback((materialId: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId !== materialId) {
      audio.pause();
      audio.src = getFileUrl(materialId);
      audio.currentTime = 0;
      setPlayingId(materialId);
      setCurrentTime(0);
      setDuration(0);
    }
    audio.play();
  }, [getFileUrl, playingId]);

  const togglePlay = useCallback((materialId: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying && playingId === materialId) {
      audio.pause();
    } else {
      startAudio(materialId);
    }
  }, [isPlaying, playingId, startAudio]);

  const handleSeekStart = () => {
    wasPlayingRef.current = isPlaying;
    audioRef.current?.pause();
  };

  const handleSeekMove = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSeekValue(Number(e.target.value));
  };

  const handleSeekEnd = () => {
    const audio = audioRef.current;
    const t = seekValue;
    if (!audio || t === null) return;
    audio.currentTime = t;
    setCurrentTime(t);
    setSeekValue(null);
    if (wasPlayingRef.current) audio.play();
  };

  const handleVolume = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    setVolume(v);
    if (audioRef.current) {
      audioRef.current.volume = v;
      audioRef.current.muted  = v === 0;
    }
    setMuted(v === 0);
  };

  const toggleMute = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.muted = next;
    setMuted(next);
  };

  // ── Visibility ────────────────────────────────────────────────────────────
  const isAudioPlaying  = isPlaying && playingId !== null;
  // Показываем кнопку если есть активные уведомления ИЛИ играет аудио
  const visible = materials.length > 0 || isAudioPlaying;
  if (!visible) return null;

  // Какой набор материалов показывать в модале:
  // — нет уведомлений, играет аудио → только играющий материал
  // — есть уведомления → они + играющий (если его ещё нет в списке)
  const playingMaterial = playingId !== null
    ? allMaterials.find((m) => m.id === playingId) ?? null
    : null;

  const modalMaterials = materials.length === 0
    ? (playingMaterial ? [playingMaterial] : [])
    : (playingMaterial && !materials.some((m) => m.id === playingId)
        ? [...materials, playingMaterial]
        : materials);

  const safeIndex = Math.min(index, modalMaterials.length - 1);
  const current   = modalMaterials[safeIndex];

  const isCurrentAudio  = current?.type === 'audio' && playingId === current.id;
  const currentProgress = isCurrentAudio ? currentTime : 0;
  const currentDuration = isCurrentAudio ? duration    : 0;

  const prev = () => setIndex((i) => Math.max(0, i - 1));
  const next = () => setIndex((i) => Math.min(modalMaterials.length - 1, i + 1));

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      {/* Floating button */}
      <button
        className={[
          'absolute top-16 left-4 z-40 btn btn-circle btn-primary shadow-lg',
          isAudioPlaying ? 'ring-2 ring-primary ring-offset-2 ring-offset-base-100' : '',
        ].join(' ')}
        title={isAudioPlaying ? 'Воспроизведение...' : materials[0]?.title}
        onClick={() => { setIndex(0); setOpen(true); }}
      >
        {isAudioPlaying
          ? <MdAudiotrack size={22} className="animate-pulse" />
          : TYPE_ICON[materials[0]?.type ?? 'file']
        }
        {modalMaterials.length > 1 && (
          <span className="absolute -top-1 -right-1 badge badge-xs badge-error font-bold pointer-events-none">
            {modalMaterials.length}
          </span>
        )}
      </button>

      {/* Modal */}
      {open && current && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-6">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />

          {/* Dialog */}
          <div className="relative bg-base-100 rounded-2xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden">

            {/* Header */}
            <div className="flex items-center gap-3 px-5 py-3 border-b border-base-200">
              <span className="text-base-content/50 shrink-0">{TYPE_ICON[current.type]}</span>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm leading-tight truncate">{current.title}</div>
                {current.description && (
                  <div className="text-xs text-base-content/50 truncate mt-0.5">{current.description}</div>
                )}
              </div>
              <button className="btn btn-ghost btn-xs btn-square shrink-0" onClick={() => setOpen(false)}>
                <MdClose size={16} />
              </button>
            </div>

            {/* Content */}
            <div className="p-5 flex flex-col items-center gap-3">

              {/* Image */}
              {current.type === 'image' && current.filePath && (
                <RawImage
                  src={getFileUrl(current.id)}
                  alt={current.title}
                  className="w-full rounded-lg object-contain max-h-[60vh]"
                />
              )}

              {/* Audio player */}
              {current.type === 'audio' && current.filePath && (
                <div className="w-full bg-base-200 rounded-xl p-4 flex flex-col gap-3">

                  {/* Row 1: play + seek */}
                  <div className="flex items-center gap-3">
                    <button
                      className="btn btn-circle btn-primary btn-sm shrink-0"
                      onClick={() => togglePlay(current.id)}
                      aria-label={isCurrentAudio && isPlaying ? 'Пауза' : 'Играть'}
                    >
                      {isCurrentAudio && isPlaying
                        ? <MdPause size={18} />
                        : <MdPlayArrow size={18} />
                      }
                    </button>

                    <span className="text-xs text-base-content/60 tabular-nums w-10 shrink-0">
                      {formatTime(seekValue ?? currentProgress)}
                    </span>

                    <input
                      type="range"
                      className="range range-xs range-primary flex-1"
                      min={0}
                      max={currentDuration || 1}
                      step={0.5}
                      value={seekValue ?? currentProgress}
                      onPointerDown={handleSeekStart}
                      onChange={handleSeekMove}
                      onPointerUp={handleSeekEnd}
                    />

                    <span className="text-xs text-base-content/60 tabular-nums w-10 shrink-0 text-right">
                      {formatTime(currentDuration)}
                    </span>
                  </div>

                  {/* Row 2: volume */}
                  <div className="flex items-center gap-2">
                    <button
                      className="btn btn-ghost btn-xs btn-square shrink-0"
                      onClick={toggleMute}
                      aria-label={muted ? 'Включить звук' : 'Выключить звук'}
                    >
                      {muted || volume === 0
                        ? <MdVolumeOff  size={16} />
                        : volume < 0.5
                          ? <MdVolumeDown size={16} />
                          : <MdVolumeUp   size={16} />
                      }
                    </button>
                    <input
                      type="range"
                      className="range range-xs flex-1"
                      min={0}
                      max={1}
                      step={0.02}
                      value={muted ? 0 : volume}
                      onChange={handleVolume}
                    />
                  </div>
                </div>
              )}

              {/* Video */}
              {current.type === 'video' && current.filePath && (
                <video
                  controls
                  src={getFileUrl(current.id)}
                  className="w-full rounded-lg max-h-[55vh]"
                  autoPlay
                />
              )}

              {/* File download */}
              {current.type === 'file' && current.filePath && (
                <a
                  href={getFileUrl(current.id)}
                  download={current.originalFilename}
                  className="btn btn-primary gap-2"
                >
                  <MdDownload size={16} />
                  {current.originalFilename ?? 'Скачать файл'}
                </a>
              )}

              {/* Link */}
              {current.type === 'link' && current.url && (
                <a
                  href={current.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary gap-2"
                >
                  <MdOpenInNew size={16} />
                  Открыть ссылку
                </a>
              )}
            </div>

            {/* Pagination */}
            {modalMaterials.length > 1 && (
              <div className="flex items-center justify-between px-5 pb-4 pt-1">
                <button
                  className="btn btn-ghost btn-sm gap-1"
                  disabled={safeIndex === 0}
                  onClick={prev}
                >
                  <MdChevronLeft size={18} /> Назад
                </button>
                <span className="text-xs text-base-content/40">
                  {safeIndex + 1} / {modalMaterials.length}
                </span>
                <button
                  className="btn btn-ghost btn-sm gap-1"
                  disabled={safeIndex === modalMaterials.length - 1}
                  onClick={next}
                >
                  Вперёд <MdChevronRight size={18} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
