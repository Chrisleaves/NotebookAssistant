import {
  BookOpen,
  Briefcase,
  Cpu,
  FlaskConical,
  GraduationCap,
  Layers,
  type LucideIcon,
} from 'lucide-react';

export const NOTEBOOK_ICONS: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: 'book-open', label: '研读', icon: BookOpen },
  { id: 'cpu', label: '技术', icon: Cpu },
  { id: 'layers', label: '架构', icon: Layers },
  { id: 'flask-conical', label: '实验', icon: FlaskConical },
  { id: 'briefcase', label: '项目', icon: Briefcase },
  { id: 'graduation-cap', label: '学术', icon: GraduationCap },
];

export const NOTEBOOK_ACCENTS = [
  { hex: '#2563EB', name: '知识蓝' },
  { hex: '#059669', name: '翠玉绿' },
  { hex: '#7C3AED', name: '思辨紫' },
  { hex: '#D97706', name: '琥珀金' },
  { hex: '#0D9488', name: '青瓷绿' },
  { hex: '#475569', name: '石板灰' },
];

export function getNotebookIcon(id: string): LucideIcon {
  return NOTEBOOK_ICONS.find((item) => item.id === id)?.icon || BookOpen;
}
