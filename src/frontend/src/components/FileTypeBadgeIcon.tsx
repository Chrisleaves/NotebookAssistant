import { memo, useId } from 'react';
import type { StudioArtifactType, TreeZone } from '@/api/types';
import { cn, getExtension } from '@/lib/utils';

export type FileBadgeKind =
  | 'pdf'
  | 'docx'
  | 'pptx'
  | 'md'
  | 'xlsx'
  | 'png'
  | 'jpg'
  | 'img'
  | 'json'
  | 'report'
  | 'deck'
  | 'cards'
  | 'mindmap'
  | 'file';

interface BadgePalette {
  label: string;
  discTop: string;
  discMid: string;
  discBottom: string;
  rimColor: string;
  lineColor: string;
  badgeTop: string;
  badgeBottom: string;
  badgeLip: string;
  badgeBorder: string;
  textColor: string;
  fontSize: number;
  letterSpacing?: string;
}

const PALETTES: Record<FileBadgeKind, BadgePalette> = {
  docx: {
    label: 'DOCX',
    discTop: '#7DE2FC',
    discMid: '#3B82F6',
    discBottom: '#1D4ED8',
    rimColor: '#1E3A8A',
    lineColor: 'rgba(23, 37, 84, 0.36)',
    badgeTop: '#2563EB',
    badgeBottom: '#172554',
    badgeLip: '#0F1B44',
    badgeBorder: 'rgba(147, 197, 253, 0.45)',
    textColor: '#FFFFFF',
    fontSize: 10.6,
    letterSpacing: '-0.2px',
  },
  pdf: {
    label: 'PDF',
    discTop: '#FF7A7A',
    discMid: '#EE2737',
    discBottom: '#B91C1C',
    rimColor: '#88131B',
    lineColor: 'rgba(105, 14, 20, 0.36)',
    badgeTop: '#FFFFFF',
    badgeBottom: '#F1ECEB',
    badgeLip: '#D6CCCA',
    badgeBorder: 'rgba(255, 255, 255, 0.92)',
    textColor: '#C81E1E',
    fontSize: 12.2,
    letterSpacing: '0.2px',
  },
  pptx: {
    label: 'PPTX',
    discTop: '#FDE047',
    discMid: '#FB923C',
    discBottom: '#E11D48',
    rimColor: '#9F1239',
    lineColor: 'rgba(124, 45, 18, 0.34)',
    badgeTop: '#EA580C',
    badgeBottom: '#9A3412',
    badgeLip: '#7C2D12',
    badgeBorder: 'rgba(254, 215, 170, 0.45)',
    textColor: '#FFFFFF',
    fontSize: 10.6,
    letterSpacing: '-0.2px',
  },
  md: {
    label: 'MD',
    discTop: '#64748B',
    discMid: '#283241',
    discBottom: '#0F172A',
    rimColor: '#020617',
    lineColor: 'rgba(2, 6, 23, 0.44)',
    badgeTop: '#475569',
    badgeBottom: '#1E293B',
    badgeLip: '#0F172A',
    badgeBorder: 'rgba(148, 163, 184, 0.4)',
    textColor: '#F8FAFC',
    fontSize: 13.2,
    letterSpacing: '0.4px',
  },
  xlsx: {
    label: 'XLSX',
    discTop: '#86EFAC',
    discMid: '#22C55E',
    discBottom: '#15803D',
    rimColor: '#14532D',
    lineColor: 'rgba(20, 83, 45, 0.36)',
    badgeTop: '#166534',
    badgeBottom: '#0F3F22',
    badgeLip: '#092B16',
    badgeBorder: 'rgba(134, 239, 172, 0.42)',
    textColor: '#FFFFFF',
    fontSize: 10.6,
    letterSpacing: '-0.2px',
  },
  png: {
    label: 'PNG',
    discTop: '#67E8F9',
    discMid: '#0EA5E9',
    discBottom: '#0369A1',
    rimColor: '#0C4A6E',
    lineColor: 'rgba(12, 74, 110, 0.34)',
    badgeTop: '#0284C7',
    badgeBottom: '#075985',
    badgeLip: '#0C4A6E',
    badgeBorder: 'rgba(186, 230, 253, 0.5)',
    textColor: '#FFFFFF',
    fontSize: 11.4,
    letterSpacing: '0.2px',
  },
  jpg: {
    label: 'JPG',
    discTop: '#A7F3D0',
    discMid: '#10B981',
    discBottom: '#047857',
    rimColor: '#064E3B',
    lineColor: 'rgba(6, 78, 59, 0.34)',
    badgeTop: '#059669',
    badgeBottom: '#065F46',
    badgeLip: '#064E3B',
    badgeBorder: 'rgba(167, 243, 208, 0.48)',
    textColor: '#FFFFFF',
    fontSize: 11.4,
    letterSpacing: '0.2px',
  },
  img: {
    label: 'IMG',
    discTop: '#99F6E4',
    discMid: '#14B8A6',
    discBottom: '#0F766E',
    rimColor: '#134E4A',
    lineColor: 'rgba(19, 78, 74, 0.34)',
    badgeTop: '#0D9488',
    badgeBottom: '#115E59',
    badgeLip: '#134E4A',
    badgeBorder: 'rgba(153, 246, 228, 0.48)',
    textColor: '#FFFFFF',
    fontSize: 11.4,
    letterSpacing: '0.2px',
  },
  report: {
    label: 'RPT',
    discTop: '#7CC2DD',
    discMid: '#285973',
    discBottom: '#163547',
    rimColor: '#0F2633',
    lineColor: 'rgba(15, 38, 51, 0.36)',
    badgeTop: '#2D6785',
    badgeBottom: '#173A4D',
    badgeLip: '#0E2430',
    badgeBorder: 'rgba(186, 230, 253, 0.4)',
    textColor: '#FFFFFF',
    fontSize: 11.4,
    letterSpacing: '0.1px',
  },
  deck: {
    label: 'PPT',
    discTop: '#FDE047',
    discMid: '#F97316',
    discBottom: '#C2410C',
    rimColor: '#7C2D12',
    lineColor: 'rgba(124, 45, 18, 0.34)',
    badgeTop: '#EA580C',
    badgeBottom: '#9A3412',
    badgeLip: '#6B210B',
    badgeBorder: 'rgba(254, 215, 170, 0.45)',
    textColor: '#FFFFFF',
    fontSize: 11.8,
    letterSpacing: '0.1px',
  },
  cards: {
    label: 'CARD',
    discTop: '#5EEAD4',
    discMid: '#14B8A6',
    discBottom: '#0F766E',
    rimColor: '#115E59',
    lineColor: 'rgba(17, 94, 89, 0.36)',
    badgeTop: '#0F766E',
    badgeBottom: '#134E4A',
    badgeLip: '#0A3330',
    badgeBorder: 'rgba(153, 246, 228, 0.42)',
    textColor: '#FFFFFF',
    fontSize: 10.2,
    letterSpacing: '-0.2px',
  },
  mindmap: {
    label: 'MAP',
    discTop: '#C4B5FD',
    discMid: '#7C3AED',
    discBottom: '#4C1D95',
    rimColor: '#3B0764',
    lineColor: 'rgba(59, 7, 100, 0.36)',
    badgeTop: '#6D28D9',
    badgeBottom: '#3B0764',
    badgeLip: '#270545',
    badgeBorder: 'rgba(221, 214, 254, 0.42)',
    textColor: '#FFFFFF',
    fontSize: 11.5,
    letterSpacing: '0.1px',
  },
  json: {
    label: 'JSON',
    discTop: '#DDD6FE',
    discMid: '#8B5CF6',
    discBottom: '#5B21B6',
    rimColor: '#3B0764',
    lineColor: 'rgba(59, 7, 100, 0.34)',
    badgeTop: '#6D28D9',
    badgeBottom: '#4C1D95',
    badgeLip: '#311066',
    badgeBorder: 'rgba(221, 214, 254, 0.42)',
    textColor: '#FFFFFF',
    fontSize: 10.4,
    letterSpacing: '-0.2px',
  },
  file: {
    label: 'DOC',
    discTop: '#CBD5E1',
    discMid: '#64748B',
    discBottom: '#334155',
    rimColor: '#1E293B',
    lineColor: 'rgba(15, 23, 42, 0.36)',
    badgeTop: '#475569',
    badgeBottom: '#1E293B',
    badgeLip: '#0F172A',
    badgeBorder: 'rgba(226, 232, 240, 0.4)',
    textColor: '#FFFFFF',
    fontSize: 11.4,
    letterSpacing: '0.1px',
  },
};

export function resolveFileBadgeKind(params: {
  kind?: FileBadgeKind;
  ext?: string;
  name?: string;
  zone?: TreeZone;
  studioType?: StudioArtifactType | null;
}): FileBadgeKind {
  if (params.kind) return params.kind;
  if (params.studioType) return params.studioType;
  const rawExt = (params.ext || (params.name ? getExtension(params.name) : '')).toLowerCase();
  if (rawExt === '.pdf') return 'pdf';
  if (rawExt === '.docx' || rawExt === '.doc') return 'docx';
  if (rawExt === '.pptx' || rawExt === '.ppt') return 'pptx';
  if (rawExt === '.xlsx' || rawExt === '.xls' || rawExt === '.csv') return 'xlsx';
  if (rawExt === '.png') return 'png';
  if (rawExt === '.jpg' || rawExt === '.jpeg') return 'jpg';
  if (rawExt === '.webp' || rawExt === '.gif' || rawExt === '.bmp' || rawExt === '.svg') {
    return 'img';
  }
  if (rawExt === '.md' || rawExt === '.markdown' || params.zone === 'notes') return 'md';
  if (rawExt === '.json') return 'json';
  return 'file';
}

export interface FileTypeBadgeIconProps {
  kind?: FileBadgeKind;
  ext?: string;
  name?: string;
  zone?: TreeZone;
  studioType?: StudioArtifactType | null;
  className?: string;
}

/**
 * High-fidelity 3D glossy circular file-type badge SVG icon (DOCX / PDF / PPTX / MD / XLSX / Studio).
 * Uses React useId() for collision-free gradients and scales crisply at any DPR or font-scale tier.
 */
export const FileTypeBadgeIcon = memo(function FileTypeBadgeIcon({
  kind,
  ext,
  name,
  zone,
  studioType,
  className,
}: FileTypeBadgeIconProps) {
  const uid = useId().replace(/:/g, '');
  const resolved = resolveFileBadgeKind({ kind, ext, name, zone, studioType });
  const p = PALETTES[resolved];

  const discGradId = `ftb-disc-${uid}`;
  const glossGradId = `ftb-gloss-${uid}`;
  const badgeGradId = `ftb-badge-${uid}`;
  const shadowGradId = `ftb-shadow-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      data-testid={`file-badge-icon-${resolved}`}
      aria-hidden="true"
      className={cn('h-[1.45rem] w-[1.45rem] shrink-0 select-none', className)}
    >
      <defs>
        <linearGradient id={discGradId} x1="14" y1="6" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.discTop} />
          <stop offset="52%" stopColor={p.discMid} />
          <stop offset="100%" stopColor={p.discBottom} />
        </linearGradient>

        <linearGradient id={glossGradId} x1="18" y1="6" x2="40" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.46" />
          <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        <linearGradient id={badgeGradId} x1="4" y1="30" x2="36" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.badgeTop} />
          <stop offset="100%" stopColor={p.badgeBottom} />
        </linearGradient>

        <radialGradient id={shadowGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0F172A" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft ambient ground shadow */}
      <ellipse cx="33" cy="57.5" rx="22" ry="4.5" fill={`url(#${shadowGradId})`} />

      {/* 3D coin outer bevel / depth rim */}
      <circle cx="36.2" cy="31.5" r="24" fill={p.rimColor} opacity="0.88" />

      {/* Main glossy 3D circular body */}
      <circle cx="33.5" cy="30.2" r="23.8" fill={`url(#${discGradId})`} />

      {/* Top-left specular light dome */}
      <ellipse cx="29" cy="18" rx="16" ry="9.5" fill={`url(#${glossGradId})`} />

      {/* Subtle bright inner rim */}
      <circle
        cx="33.5"
        cy="30.2"
        r="23.1"
        stroke="#FFFFFF"
        strokeOpacity="0.32"
        strokeWidth="1.2"
      />

      {/* Engraved recessed motif: landscape mountain/sun for images, document lines for docs */}
      {resolved === 'png' || resolved === 'jpg' || resolved === 'img' ? (
        <g>
          <circle cx="42.5" cy="20.5" r="4.2" fill="#FFFFFF" fillOpacity="0.82" />
          <path
            d="M19 37.5L28.5 24.5L36.2 33.4L41.5 27.6L49.5 37.5H19Z"
            fill={p.lineColor}
          />
          <path
            d="M20.5 37.5L28.5 26.2L36 34.4L41.5 29L48 37.5H20.5Z"
            fill="#FFFFFF"
            fillOpacity="0.28"
          />
        </g>
      ) : (
        <g>
          <rect x="21.5" y="17.5" width="21" height="3.4" rx="1.7" fill={p.lineColor} />
          <rect x="21.5" y="24.2" width="25" height="3.4" rx="1.7" fill={p.lineColor} />
          <rect x="21.5" y="30.9" width="25" height="3.4" rx="1.7" fill={p.lineColor} />
          <rect x="21.5" y="37.6" width="22.5" height="3.4" rx="1.7" fill={p.lineColor} />
          <rect x="21.5" y="44.2" width="16.5" height="3.2" rx="1.6" fill={p.lineColor} />
          {/* Fine bottom highlight lip for engraved depth */}
          <rect x="22" y="20.7" width="20" height="0.8" rx="0.4" fill="#FFFFFF" fillOpacity="0.18" />
          <rect x="22" y="27.4" width="24" height="0.8" rx="0.4" fill="#FFFFFF" fillOpacity="0.18" />
          <rect x="22" y="34.1" width="24" height="0.8" rx="0.4" fill="#FFFFFF" fillOpacity="0.18" />
        </g>
      )}

      {/* Raised bottom-left 3D badge shadow & bottom extrusion */}
      <rect x="4.5" y="34.2" width="35.5" height="22.2" rx="6.2" fill="rgba(15, 23, 42, 0.28)" />
      <rect x="2.5" y="32.2" width="35.5" height="22" rx="6" fill={p.badgeLip} />

      {/* Raised bottom-left 3D badge top face */}
      <rect
        x="2.5"
        y="30"
        width="35.5"
        height="21.6"
        rx="6"
        fill={`url(#${badgeGradId})`}
        stroke={p.badgeBorder}
        strokeWidth="0.9"
      />

      {/* Crisp uppercase format label */}
      <text
        x="20.25"
        y="44.3"
        textAnchor="middle"
        fill={p.textColor}
        fontSize={p.fontSize}
        fontWeight="800"
        fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
        style={{ letterSpacing: p.letterSpacing ?? '0px' }}
      >
        {p.label}
      </text>
    </svg>
  );
});
