// Keep the symbol set explicit so a generated name can never load another module.
import {
  Activity, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bell, BookOpen, Calendar, Camera, ChartBar, Check,
  CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleHelp, Clock, Cloud, Code2, DollarSign, Download,
  Eye, FileText, Filter, Flag, Folder, Globe, Heart, Home, Image, Info, Layers, Lightbulb, Link, List,
  Lock, Mail, MapPin, MessageCircle, Minus, Moon, Pencil, Play, Plus, RefreshCw, RotateCcw, Search, Settings,
  Shield, Star, Sun, Target, Trash2, TrendingDown, TrendingUp, TriangleAlert, User, Users, X, Zap, type LucideIcon,
} from 'lucide-react';

const icons: Record<string, LucideIcon> = {
  activity: Activity, 'arrow-down': ArrowDown, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight, 'arrow-up': ArrowUp,
  bell: Bell, book: BookOpen, calendar: Calendar, camera: Camera, chart: ChartBar, check: Check, success: CheckCircle2,
  'chevron-down': ChevronDown, 'chevron-left': ChevronLeft, 'chevron-right': ChevronRight, error: CircleAlert, help: CircleHelp, clock: Clock,
  cloud: Cloud, code: Code2, dollar: DollarSign, download: Download, eye: Eye, file: FileText, filter: Filter, flag: Flag,
  folder: Folder, globe: Globe, heart: Heart, home: Home, image: Image, info: Info, layers: Layers, lightbulb: Lightbulb,
  link: Link, list: List, lock: Lock, mail: Mail, 'map-pin': MapPin, message: MessageCircle, minus: Minus, moon: Moon,
  edit: Pencil, play: Play, plus: Plus, refresh: RefreshCw, reset: RotateCcw, search: Search, settings: Settings,
  shield: Shield, star: Star, sun: Sun, target: Target, trash: Trash2, 'trending-down': TrendingDown,
  'trending-up': TrendingUp, warning: TriangleAlert, user: User, users: Users, x: X, zap: Zap,
};

export function PresentationIcon({ name, label, className }: { name: string; label?: string; className?: string }) {
  const Symbol = Object.hasOwn(icons, name) ? icons[name] : CircleHelp;
  return <Symbol size={16} className={['shrink-0', className].join(' ')} aria-hidden={!label} aria-label={label} />;
}
