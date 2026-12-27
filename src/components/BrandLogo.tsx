import React from 'react';

export const PUCHCLOUD_LOGO_SRC = '/assets/aistudio/Neon_P_Cloud_App_Symbol_11885e5b.png';

interface BrandLogoProps {
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg';
  iconOnly?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  subtitle,
  size = 'md',
  iconOnly = false,
}) => {
  const iconDim =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-11 h-11' : 'w-9 h-9';
  const textSize =
    size === 'sm' ? 'text-[15px]' : size === 'lg' ? 'text-xl' : 'text-[16px]';

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <img
        src={PUCHCLOUD_LOGO_SRC}
        alt="PuchCloud"
        className={`${iconDim} object-contain shrink-0 select-none drop-shadow-[0_1px_2px_rgba(37,99,235,0.22)]`}
      />
      {!iconOnly && (
        <div className="min-w-0">
          <div className={`${textSize} font-extrabold tracking-tight leading-tight truncate`}>
            <span className="text-[#0B1C40] dark:text-white">Puch</span>
            <span className="text-[#0A53F2] dark:text-blue-400">Cloud</span>
          </div>
          {subtitle && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight truncate">
              {subtitle}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
