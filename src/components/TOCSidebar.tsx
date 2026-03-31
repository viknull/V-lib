'use client';

import { useState, useEffect } from 'react';
import { BookSection } from '@/types';
import { MdExpandMore, MdExpandLess, MdBook, MdClose } from 'react-icons/md';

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

function buildTree(sections: BookSection[]): TreeNode[] {
  if (sections.length === 0) return [];

  // If no level info, treat as flat list
  const hasLevels = sections.some(s => s.level !== undefined && s.level > 0);
  if (!hasLevels) {
    return sections.map(s => ({ section: s, children: [] }));
  }

  // Build tree from level info
  const roots: TreeNode[] = [];
  const stack: TreeNode[] = [];

  for (const section of sections) {
    const level = section.level ?? 0;
    const node: TreeNode = { section, children: [] };

    // Pop stack until we find parent level
    while (stack.length > 0 && (stack[stack.length - 1].section.level ?? 0) >= level) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }

    stack.push(node);
  }

  return roots;
}

export default function TOCSidebar({
  bookId,
  sections: propSections,
  currentSectionIndex = 0,
  currentTocHref = '',
  onSectionSelect,
  isOpen,
  onClose,
}: TOCSidebarProps) {
  const [sections, setSections] = useState<BookSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (propSections && propSections.length > 0) {
      setSections(propSections);
      setLoading(false);
    } else if (bookId) {
      loadSections();
    }
  }, [bookId, propSections]);

  useEffect(() => {
    const newTree = buildTree(sections);
    setTree(newTree);
    // Auto-expand first level (root chapters)
    const defaultExpanded = new Set<number>();
    sections.forEach(s => {
      if ((s.level ?? 0) <= 0) defaultExpanded.add(s.index);
    });
    setExpandedIds(defaultExpanded);
  }, [sections]);

  // Auto-expand path to current item
  useEffect(() => {
    if (!currentTocHref && currentSectionIndex === 0) return;
    const currentSection = sections.find(s =>
      s.href === currentTocHref || s.index === currentSectionIndex
    );
    if (currentSection) {
      const level = currentSection.level ?? 0;
      const toExpand = new Set(expandedIds);
      for (const s of sections) {
        if (s.index >= currentSection.index) break;
        if ((s.level ?? 0) < level) toExpand.add(s.index);
      }
      setExpandedIds(toExpand);
    }
  }, [currentTocHref, currentSectionIndex, sections]);  // eslint-disable-line react-hooks/exhaustive-deps

  const loadSections = async () => {
    try {
      const res = await fetch(`/api/books/${bookId}/sections`);
      if (!res.ok) throw new Error('Failed to load sections');
      const data = await res.json();
      setSections(data.sections || []);
    } catch (error) {
      console.error('Error loading sections:', error);
    } finally {
      setLoading(false);
    }
  };

  const toggleExpanded = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  const isCurrentSection = (section: BookSection): boolean => {
    if (currentTocHref && section.href) {
      return section.href === currentTocHref;
    }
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
      const isExpanded = expandedIds.has(section.index);
      const isCurrent = isCurrentSection(section);
      const isRead = !isCurrent && section.index < currentSectionIndex;
      const level = section.level ?? depth;

      return (
        <div key={section.href || section.index}>
          <div
            className={`
              flex items-center gap-1 py-2 px-3 cursor-pointer rounded-lg mx-1 my-0.5
              transition-colors duration-150
              ${isCurrent
                ? 'bg-primary text-primary-content font-semibold'
                : 'hover:bg-base-200'}
              ${isRead ? 'opacity-60' : ''}
            `}
            style={{ paddingLeft: `${12 + level * 16}px` }}
            onClick={() => handleSectionClick(section)}
          >
            {/* Expand/collapse toggle */}
            {hasChildren ? (
              <button
                className={`w-5 h-5 flex items-center justify-center rounded flex-shrink-0
                  ${isCurrent ? 'text-primary-content' : 'text-base-content/50 hover:text-base-content'}`}
                onClick={(e) => toggleExpanded(section.index, e)}
              >
                {isExpanded
                  ? <MdExpandLess size={16} />
                  : <MdExpandMore size={16} />
                }
              </button>
            ) : (
              <span className="w-5 h-5 flex-shrink-0" />
            )}

            {/* Title */}
            <span className={`flex-1 text-sm leading-snug ${level === 0 ? 'font-medium' : ''}`}>
              {section.title || `Глава ${section.index + 1}`}
            </span>

            {/* Current indicator */}
            {isCurrent && (
              <span className="w-2 h-2 rounded-full bg-primary-content flex-shrink-0" />
            )}
          </div>

          {/* Children */}
          {hasChildren && isExpanded && (
            <div>
              {renderNodes(children, depth + 1)}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <>
      {/* Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40"
          onClick={onClose}
        />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed top-0 left-0 h-full bg-base-100 shadow-xl z-50
        w-80 transition-transform duration-300
        ${isOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>
        {/* Header */}
        <div className="h-14 flex items-center justify-between px-4 border-b border-base-200">
          <h2 className="text-lg font-bold">Содержание</h2>
          <button className="btn btn-ghost btn-square btn-sm" onClick={onClose}>
            <MdClose size={20} />
          </button>
        </div>

        {/* Sections list */}
        <div className="overflow-y-auto" style={{ height: 'calc(100% - 3.5rem)' }}>
          {loading ? (
            <div className="flex justify-center items-center py-8">
              <span className="loading loading-spinner"></span>
            </div>
          ) : sections.length === 0 ? (
            <div className="text-center py-8 text-base-content/50">
              <MdBook size={48} className="mx-auto mb-2 opacity-50" />
              <p className="text-sm">Содержание не найдено</p>
            </div>
          ) : (
            <div className="py-2">
              {renderNodes(tree)}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
