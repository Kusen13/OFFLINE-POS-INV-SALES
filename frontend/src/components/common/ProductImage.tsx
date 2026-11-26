import { isValidImageUrl } from '../../utils/imageCompressor';
import { CategoryIcon } from './CategoryIcon';

interface ProductImageProps {
  src?: string | null;
  alt?: string;
  category?: string;
  className?: string; // size & style: e.g. "w-8 h-8 rounded-lg"
  iconClassName?: string;
}

/**
 * Enterprise Product Image Component
 * Renders the product's thumbnail image with automatic fallback to CategoryIcon.
 * Handles broken URLs, offline cache misses, and data URLs gracefully.
 */
export function ProductImage({
  src,
  alt = '',
  category,
  className = 'w-8 h-8 rounded-lg',
  iconClassName = 'w-4 h-4 text-surface-400',
}: ProductImageProps) {
  const hasValidImage = isValidImageUrl(src);

  return (
    <div className={`relative shrink-0 overflow-hidden bg-surface-800 border border-surface-700/60 flex items-center justify-center shadow-xs ${className}`}>
      {hasValidImage ? (
        <img
          src={src!}
          alt={alt}
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
          loading="lazy"
          onError={(e) => {
            (e.currentTarget as HTMLElement).style.display = 'none';
            const fallback = (e.currentTarget as HTMLElement).nextElementSibling;
            if (fallback) (fallback as HTMLElement).classList.remove('hidden');
          }}
        />
      ) : null}
      <div
        className={`w-full h-full flex items-center justify-center text-surface-400 ${
          hasValidImage ? 'hidden' : ''
        }`}
      >
        <CategoryIcon name={category} className={iconClassName} />
      </div>
    </div>
  );
}

