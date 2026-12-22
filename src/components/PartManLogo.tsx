import React from 'react';

interface PartManLogoProps {
  compact?: boolean;
  light?: boolean;
}

export const PartManLogo: React.FC<PartManLogoProps> = ({ compact = false, light = false }) => {
  return (
    <div className="flex items-center gap-2.5 select-none shrink-0">
      <svg
        width={compact ? 32 : 38}
        height={compact ? 32 : 38}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="40"
          height="40"
          rx="10"
          fill={light ? '#FFFFFF' : '#075052'}
        />
        <path
          d="M12 29V11H21.5C25.6421 11 29 14.134 29 18C29 21.866 25.6421 25 21.5 25H16.5V29H12ZM16.5 21H21.2C23.0225 21 24.5 19.6569 24.5 18C24.5 16.3431 23.0225 15 21.2 15H16.5V21Z"
          fill={light ? '#075052' : '#FFFFFF'}
        />
        <circle cx="27.5" cy="28" r="3" fill="#128C78" />
      </svg>
      <div className="leading-tight">
        <div
          className={`font-bold tracking-tight whitespace-nowrap ${
            compact ? 'text-base' : 'text-lg'
          } ${light ? 'text-white' : 'text-[#075052]'}`}
        >
          پارت‌من
        </div>
        {!compact && (
          <div
            className={`text-[11px] font-medium whitespace-nowrap ${
              light ? 'text-white/80' : 'text-[#5B6B76]'
            }`}
          >
            PartMan CRM
          </div>
        )}
      </div>
    </div>
  );
};
