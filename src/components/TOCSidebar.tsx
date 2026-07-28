'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { BookSection, BookMaterial, MaterialType } from '@/types';
import {
  MdExpandMore, MdExpandLess, MdBook, MdClose,
  MdAttachFile, MdImage, MdAudiotrack, MdVideocam, MdLink, MdDownload, MdOpenInNew,
  MdPlayArrow, MdPause, MdVolumeUp, MdVolumeOff, MdVolumeDown,
} from 'react-icons/md';
import RawImage from '@/components/RawImage';
import { fetchBookMaterials, fetchBookSections, getBookMaterialFileUrl } from '@/components/reader/readerApi';

interface TOCSidebarProps {
  bookId: number;
  sections?: BookSection[];
  currentSectionIndex?: number;
  currentTocHref?: string;
  onSectionSelect: (section: BookSection) => void;
  isOpen: boolean;
  onClose: () => void;
}

interface TreeNode {
  section: BookSection;
  children: TreeNode[];
}

type MaterialsLoadStatus = 'idle' | 'loading' | 'loaded' | 'error';

function buildTree(sections: BookSection[]): TreeNode[] {
  if (sections.length === 0) return [];
  const hasLevels = sections.some(s => s.level !== undefined && s.level > 0);
  if (!hasLevels) return sections.map(s => ({ section: s, children: [] }));

  const roots: TreeNode[] = [];
  const stack: TreeNode[] = [];
  for (const section of sections) {
    const level = section.level ?? 0;
    const node: TreeNode = { section, children: [] };
    while (stack.length > 0 && (stack[stack.length - 1].section.level ?? 0) >= level) stack.pop();
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].children.push(node);
    stack.push(node);
  }
  return roots;
}

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const MATERIAL_ICON: Record<MaterialType, React.ReactNode> = {
  file:  <MdAttachFile size={16} />,
  image: <MdImage      size={16} />,
  audio: <MdAudiotrack size={16} />,
  video: <MdVideocam   size={16} />,
  link:  <MdLink       size={16} />,
};

// ── Mini audio player ─────────────────────────────────────────────────────────

interface AudioPlayerProps {
  src: string;
  materialId: number;
  playingId: number | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  seekValue: number | null;
  onPlay:       (id: number) => void;
  onPause:      () => void;
  onSeekStart:  () => void;
  onSeekMove:   (v: number) => void;
  onSeekEnd:    () => void;
  onVolumeChange: (v: number) => void;
  volume: number;
  muted: boolean;
  onToggleMute: () => void;
}

function AudioPlayer({
  materialId, playingId, isPlaying,
  currentTime, duration, seekValue,
  onPlay, onPause, onSeekStart, onSeekMove, onSeekEnd,
  onVolumeChange, volume, muted, onToggleMute,
}: AudioPlayerProps) {
  const active   = playingId === materialId;
  const progress = active ? (seekValue ?? currentTime) : 0;
  const dur      = active ? duration : 0;

  return (
    <div className="mt-2 bg-base-200 rounded-lg p-2 flex flex-col gap-1.5">
      {/* Row 1: play + seek */}
      <div className="flex items-center gap-2">
        <button
          className="btn btn-circle btn-primary btn-xs shrink-0"
          onClick={() => (active && isPlaying ? onPause() : onPlay(materialId))}
        >
          {active && isPlaying ? <MdPause size={14} /> : <MdPlayArrow size={14} />}
        </button>
        <span className="text-xs tabular-nums text-base-content/60 w-8 shrink-0">
          {formatTime(progress)}
        </span>
        <input
          type="range"
          className="range range-xs range-primary flex-1"
          min={0} max={dur || 1} step={0.5}
          value={progress}
          onPointerDown={onSeekStart}
          onChange={(e) => onSeekMove(Number(e.target.value))}
          onPointerUp={onSeekEnd}
        />
        <span className="text-xs tabular-nums text-base-content/60 w-8 shrink-0 text-right">
          {formatTime(dur)}
        </span>
      </div>
      {/* Row 2: volume */}
      <div className="flex items-center gap-1">
        <button className="btn btn-ghost btn-xs btn-square" onClick={onToggleMute}>
          {muted || volume === 0
            ? <MdVolumeOff  size={14} />
            : volume < 0.5
              ? <MdVolumeDown size={14} />
              : <MdVolumeUp   size={14} />
          }
        </button>
        <input
          type="range"
          className="range range-xs flex-1"
          min={0} max={1} step={0.02}
          value={muted ? 0 : volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function TOCSidebar({
  bookId,
  sections: propSections,
  currentSectionIndex = 0,
  currentTocHref = '',
  onSectionSelect,
  isOpen,
  onClose,
}: TOCSidebarProps) {
  const [tab, setTab]               = useState<'toc' | 'materials'>('toc');
  const [sections, setSections]     = useState<BookSection[]>([]);
  const [loading, setLoading]       = useState(true);
  const [tree, setTree]             = useState<TreeNode[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [materials, setMaterials]   = useState<BookMaterial[]>([]);
  const [materialsStatus, setMaterialsStatus] = useState<MaterialsLoadStatus>('idle');
  const [materialsBookId, setMaterialsBookId] = useState<number | null>(null);
  const materialsAbortRef = useRef<AbortController | null>(null);

  // ── Audio state ─────────────────────────────────────────────────────────────
  const audioRef                          = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId]         = useState<number | null>(null);
  const [isPlaying, setIsPlaying]         = useState(false);
  const [currentTime, setCurrentTime]     = useState(0);
  const [duration, setDuration]           = useState(0);
  const [volume, setVolume]               = useState(1);
  const [muted, setMuted]                 = useState(false);
  const [seekValue, setSeekValue]         = useState<number | null>(null);
  const wasPlayingRef                     = useRef(false);

  useEffect(() => {
    const audio = new Audio();
    audio.volume = 1;
    const onTime  = () => setCurrentTime(audio.currentTime);
    const onDur   = () => setDuration(audio.duration);
    const onEnded = () => setIsPlaying(false);
    const onPlay  = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    audio.addEventListener('timeupdate',     onTime);
    audio.addEventListener('durationchange', onDur);
    audio.addEventListener('ended',          onEnded);
    audio.addEventListener('play',           onPlay);
    audio.addEventListener('pause',          onPause);
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate',     onTime);
      audio.removeEventListener('durationchange', onDur);
      audio.removeEventListener('ended',          onEnded);
      audio.removeEventListener('play',           onPlay);
      audio.removeEventListener('pause',          onPause);
      audio.src = '';
    };
  }, []);

  const fileUrl = useCallback((id: number) => getBookMaterialFileUrl(bookId, id), [bookId]);

  const handlePlay = useCallback((id: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId !== id) {
      audio.pause();
      audio.src = fileUrl(id);
      audio.currentTime = 0;
      setPlayingId(id);
      setCurrentTime(0);
      setDuration(0);
    }
    audio.play();
  }, [fileUrl, playingId]);

  const handlePause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const handleSeekStart = useCallback(() => {
    wasPlayingRef.current = isPlaying;
    audioRef.current?.pause();
  }, [isPlaying]);

  const handleSeekMove = useCallback((v: number) => {
    setSeekValue(v);
  }, []);

  const handleSeekEnd = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || seekValue === null) return;
    audio.currentTime = seekValue;
    setCurrentTime(seekValue);
    setSeekValue(null);
    if (wasPlayingRef.current) audio.play();
  }, [seekValue]);

  const handleVolumeChange = useCallback((v: number) => {
    setVolume(v);
    if (audioRef.current) {
      audioRef.current.volume = v;
      audioRef.current.muted  = v === 0;
    }
    setMuted(v === 0);
  }, []);

  const handleToggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.muted = next;
    setMuted(next);
  }, [muted]);

  // ── Sections ─────────────────────────────────────────────────────────────────

  const loadSections = useCallback(async () => {
    setLoading(true);
    try {
      setSections(await fetchBookSections(bookId));
    } catch (error) {
      console.error('Error loading sections:', error);
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  const loadMaterials = useCallback(async () => {
    materialsAbortRef.current?.abort();
    const controller = new AbortController();
    materialsAbortRef.current = controller;
    setMaterialsBookId(bookId);
    setMaterialsStatus('loading');

    try {
      const nextMaterials = await fetchBookMaterials(bookId, controller.signal);
      if (materialsAbortRef.current !== controller) return;

      setMaterials(nextMaterials);
      setMaterialsStatus('loaded');
    } catch (error) {
      if (controller.signal.aborted || materialsAbortRef.current !== controller) return;

      console.error('Error loading materials:', error);
      setMaterialsStatus('error');
    } finally {
      if (materialsAbortRef.current === controller) {
        materialsAbortRef.current = null;
      }
    }
  }, [bookId]);

  useEffect(() => () => {
    materialsAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (propSections && propSections.length > 0) {
      setSections(propSections);
      setLoading(false);
      return;
    }

    if (bookId) {
      void loadSections();
    }
  }, [bookId, loadSections, propSections]);

  useEffect(() => {
    const newTree = buildTree(sections);
    setTree(newTree);
    const defaultExpanded = new Set<number>();
    sections.forEach(s => { if ((s.level ?? 0) <= 0) defaultExpanded.add(s.index); });
    setExpandedIds(defaultExpanded);
  }, [sections]);

  useEffect(() => {
    if (!currentTocHref && currentSectionIndex === 0) return;
    const currentSection = sections.find(s => s.href === currentTocHref || s.index === currentSectionIndex);
    if (currentSection) {
      const level = currentSection.level ?? 0;
      const toExpand = new Set<number>();
      for (const s of sections) {
        if (s.index >= currentSection.index) break;
        if ((s.level ?? 0) < level) toExpand.add(s.index);
      }
      setExpandedIds((current) => {
        const next = new Set(current);
        toExpand.forEach((index) => next.add(index));
        return next;
      });
    }
  }, [currentTocHref, currentSectionIndex, sections]);

  useEffect(() => {
    // An empty list is a completed request, not a signal to fetch again.
    if (tab === 'materials' && materialsBookId !== bookId) {
      void loadMaterials();
    }
  }, [bookId, loadMaterials, materialsBookId, tab]);

  const toggleExpanded = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index); else next.add(index);
      return next;
    });
  };

  const isCurrentSection = (section: BookSection): boolean => {
    if (currentTocHref && section.href) return section.href === currentTocHref;
    return section.index === currentSectionIndex;
  };

  const handleSectionClick = (section: BookSection) => {
    onSectionSelect(section);
    onClose();
  };

  const renderNodes = (nodes: TreeNode[], depth = 0): React.ReactNode => {
    return nodes.map(node => {
      const { section, children } = node;
      const hasChildren = children.length > 0;
      const isExpanded  = expandedIds.has(section.index);
      const isCurrent   = isCurrentSection(section);
      const isRead      = !isCurrent && section.index < currentSectionIndex;
      const level       = section.level ?? depth;
      return (
        <div key={section.href || section.index}>
          <div
            className={[
              'flex items-center gap-1 py-2 px-3 cursor-pointer rounded-lg mx-1 my-0.5 transition-colors duration-150',
              isCurrent ? 'bg-primary text-primary-content font-semibold' : 'hover:bg-base-200',
              isRead ? 'opacity-60' : '',
            ].join(' ')}
            style={{ paddingLeft: `${12 + level * 16}px` }}
            onClick={() => handleSectionClick(section)}
          >
            {hasChildren ? (
              <button
                className={`w-5 h-5 flex items-center justify-center rounded shrink-0 ${isCurrent ? 'text-primary-content' : 'text-base-content/50 hover:text-base-content'}`}
                onClick={(e) => toggleExpanded(section.index, e)}
              >
                {isExpanded ? <MdExpandLess size={16} /> : <MdExpandMore size={16} />}
              </button>
            ) : (
              <span className="w-5 h-5 shrink-0" />
            )}
            <span className={`flex-1 text-sm leading-snug ${level === 0 ? 'font-medium' : ''}`}>
              {section.title || `Глава ${section.index + 1}`}
            </span>
            {isCurrent && <span className="w-2 h-2 rounded-full bg-primary-content shrink-0" />}
          </div>
          {hasChildren && isExpanded && <div>{renderNodes(children, depth + 1)}</div>}
        </div>
      );
    });
  };

  // ── Render materials ──────────────────────────────────────────────────────────

  const renderMaterials = () => {
    if (materialsBookId !== bookId || materialsStatus === 'idle' || materialsStatus === 'loading') {
      return (
        <div className="flex justify-center items-center py-8">
          <span className="loading loading-spinner" />
        </div>
      );
    }
    if (materialsStatus === 'error') {
      return (
        <div className="text-center py-8 px-4 text-base-content/60">
          <MdAttachFile size={48} className="mx-auto mb-2 opacity-50" />
          <p className="text-sm mb-3">Не удалось загрузить материалы</p>
          <button className="btn btn-sm btn-outline" onClick={() => void loadMaterials()}>
            Повторить
          </button>
        </div>
      );
    }
    if (materials.length === 0) {
      return (
        <div className="text-center py-8 text-base-content/50">
          <MdAttachFile size={48} className="mx-auto mb-2 opacity-50" />
          <p className="text-sm">Нет материалов</p>
        </div>
      );
    }
    return (
      <ul className="divide-y divide-base-200">
        {materials.map((m) => {
          const url = fileUrl(m.id);
          return (
            <li key={m.id} className="px-4 py-3">
              {/* Header row */}
              <div className="flex items-start gap-2">
                <span className="text-base-content/40 mt-0.5 shrink-0">{MATERIAL_ICON[m.type]}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium leading-snug">{m.title}</div>
                  {m.description && (
                    <div className="text-xs text-base-content/50 mt-0.5">{m.description}</div>
                  )}
                </div>
                {/* Action button for non-image/audio types */}
                {m.type !== 'image' && m.type !== 'audio' && (
                  <div className="shrink-0">
                    {m.type === 'link' && m.url ? (
                      <a href={m.url} target="_blank" rel="noopener noreferrer"
                        className="btn btn-xs btn-ghost" title="Открыть">
                        <MdOpenInNew size={14} />
                      </a>
                    ) : m.filePath ? (
                      <a href={url} target="_blank" rel="noopener noreferrer"
                        className="btn btn-xs btn-ghost" title="Скачать" download={m.originalFilename}>
                        <MdDownload size={14} />
                      </a>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Image preview */}
              {m.type === 'image' && m.filePath && (
                <RawImage
                  src={url}
                  alt={m.title}
                  className="mt-2 w-full rounded-lg object-contain max-h-48 bg-base-200"
                />
              )}

              {/* Audio player */}
              {m.type === 'audio' && m.filePath && (
                <AudioPlayer
                  src={url}
                  materialId={m.id}
                  playingId={playingId}
                  isPlaying={isPlaying}
                  currentTime={currentTime}
                  duration={duration}
                  seekValue={seekValue}
                  onPlay={handlePlay}
                  onPause={handlePause}
                  onSeekStart={handleSeekStart}
                  onSeekMove={handleSeekMove}
                  onSeekEnd={handleSeekEnd}
                  onVolumeChange={handleVolumeChange}
                  volume={volume}
                  muted={muted}
                  onToggleMute={handleToggleMute}
                />
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  // ── JSX ───────────────────────────────────────────────────────────────────────

  return (
    <>
      {isOpen && <div className="fixed inset-0 bg-black/50 z-40" onClick={onClose} />}

      <aside className={`fixed top-0 left-0 h-full bg-base-100 shadow-xl z-50 flex flex-col w-80 transition-transform duration-300 ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        {/* Header */}
        <div className="h-14 flex items-center justify-between px-4 border-b border-base-200 shrink-0">
          <div className="tabs tabs-border tabs-sm">
            <button className={`tab${tab === 'toc' ? ' tab-active' : ''}`} onClick={() => setTab('toc')}>
              Содержание
            </button>
            <button className={`tab${tab === 'materials' ? ' tab-active' : ''}`} onClick={() => setTab('materials')}>
              Материалы
            </button>
          </div>
          <button className="btn btn-ghost btn-square btn-sm" onClick={onClose}>
            <MdClose size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto flex-1">
          {tab === 'toc' ? (
            loading ? (
              <div className="flex justify-center items-center py-8">
                <span className="loading loading-spinner" />
              </div>
            ) : sections.length === 0 ? (
              <div className="text-center py-8 text-base-content/50">
                <MdBook size={48} className="mx-auto mb-2 opacity-50" />
                <p className="text-sm">Содержание не найдено</p>
              </div>
            ) : (
              <div className="py-2">{renderNodes(tree)}</div>
            )
          ) : renderMaterials()}
        </div>
      </aside>
    </>
  );
}
