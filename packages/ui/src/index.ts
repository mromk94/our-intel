/**
 * @our-intel/ui — Our Intel React component library (web + admin).
 *
 * Usage: import '@our-intel/ui/styles.css' once at app root, wrap with
 * <ThemeProvider> + <ToastProvider>, and render inside an element with
 * class "oi" to activate the design system scope.
 */

export { ThemeProvider, useTheme } from './theme/ThemeProvider';
export type { ThemeContextValue } from './theme/ThemeProvider';

export { Button } from './components/Button';
export type { ButtonProps, ButtonVariant, ButtonSize } from './components/Button';
export { IconButton } from './components/IconButton';
export type { IconButtonProps } from './components/IconButton';

export { Input } from './components/Input';
export type { InputProps } from './components/Input';
export { SearchField } from './components/SearchField';
export type { SearchFieldProps } from './components/SearchField';
export { Select } from './components/Select';
export type { SelectProps, SelectOption } from './components/Select';
export { LocationSelector, CategorySelector } from './components/selectors';
export type {
  LocationSelectorProps,
  CategorySelectorProps,
  CategoryGroup,
} from './components/selectors';

export { Flag, isoToFlagEmoji } from './components/Flag';
export type { FlagProps } from './components/Flag';
export { LocationPill } from './components/LocationPill';
export type { LocationPillProps } from './components/LocationPill';
export { LocationHeader } from './components/LocationHeader';
export type { LocationHeaderProps } from './components/LocationHeader';

export { VerificationBadge } from './components/VerificationBadge';
export type { VerificationBadgeProps } from './components/VerificationBadge';
export { StatusIndicator } from './components/StatusIndicator';
export type { StatusIndicatorProps } from './components/StatusIndicator';
export { FilterChip } from './components/FilterChip';
export type { FilterChipProps } from './components/FilterChip';

export { IntelCard } from './components/IntelCard';
export type { IntelCardProps, IntelCardData, IntelCardVariant } from './components/IntelCard';
export { ProfileCard, Avatar } from './components/ProfileCard';
export type { ProfileCardProps, AvatarProps } from './components/ProfileCard';
export { CommentItem } from './components/CommentItem';
export type { CommentItemProps, CommentData } from './components/CommentItem';

export { TopNav } from './components/TopNav';
export type { TopNavProps } from './components/TopNav';
export { BottomNav } from './components/BottomNav';
export type { BottomNavProps, BottomNavItem } from './components/BottomNav';

export { BottomSheet } from './components/BottomSheet';
export type { BottomSheetProps } from './components/BottomSheet';
export { Anchored } from './components/Anchored';
export type { AnchoredProps } from './components/Anchored';
export { Modal, ConfirmDialog } from './components/Modal';
export type { ModalProps, ConfirmDialogProps } from './components/Modal';
export { ToastProvider, useToast } from './components/Toast';
export type { ToastKind, ToastItem } from './components/Toast';

export { Skeleton, SkeletonCard } from './components/Skeleton';
export type { SkeletonProps } from './components/Skeleton';
export { EmptyState, ErrorState } from './components/StateViews';
export type { StateViewProps } from './components/StateViews';

export { MediaPreview, ImageGallery, VideoPreview } from './components/Media';
export type { MediaPreviewProps, MediaItem, MediaKind } from './components/Media';

export { StatCard } from './components/StatCard';
export type { StatCardProps } from './components/StatCard';
export { MapMarker } from './components/MapMarker';
export type { MapMarkerProps } from './components/MapMarker';

export * from './components/icons';
