import { useState, useEffect } from 'react';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import type { BusinessDepartment } from '../../types/product';

export interface BusinessFilterRibbonProps {
  selectedBusiness: string; // 'all' or department.id
  onChange?: (businessId: string) => void;
  onSelectBusiness?: (businessId: string) => void;
  showAllOption?: boolean;
  allLabel?: string;
  counts?: Record<string, number>;
  className?: string;
  compact?: boolean;
}

export function BusinessFilterRibbon({
  selectedBusiness,
  onChange,
  onSelectBusiness,
  showAllOption = true,
  allLabel = 'All Businesses',
  counts,
  className = '',
  compact = false,
}: BusinessFilterRibbonProps) {
  const [departments, setDepartments] = useState<BusinessDepartment[]>(() => getAllBusinessDepartments());

  const handleSelect = (id: string) => {
    if (onChange) onChange(id);
    if (onSelectBusiness) onSelectBusiness(id);
  };

  useEffect(() => {
    const handleDeptUpdated = () => setDepartments(getAllBusinessDepartments());
    window.addEventListener('pos_departments_updated', handleDeptUpdated);
    return () => window.removeEventListener('pos_departments_updated', handleDeptUpdated);
  }, []);

  return (
    <div className={`flex items-center gap-1.5 p-1 rounded-xl bg-surface-900 border border-surface-800 shadow-xs overflow-x-auto no-scrollbar shrink-0 select-none ${className}`}>
      {showAllOption && (
        <button
          type="button"
          onClick={() => handleSelect('all')}
          className={`flex items-center gap-1.5 rounded-lg whitespace-nowrap transition-all cursor-pointer font-medium ${
            compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'
          } ${
            selectedBusiness === 'all'
              ? 'bg-surface-800 text-white border border-surface-700 shadow-xs font-semibold'
              : 'text-surface-400 hover:text-surface-200 hover:bg-surface-850/60'
          }`}
        >
          <span>{allLabel}</span>
          {counts && counts['all'] !== undefined && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                selectedBusiness === 'all' ? 'bg-primary-500/20 text-primary-300 font-bold' : 'bg-surface-800 text-surface-400'
              }`}
            >
              {counts['all']}
            </span>
          )}
        </button>
      )}

      {departments.map((dept) => {
        const isSelected = selectedBusiness === dept.id;
        const count = counts?.[dept.id];

        return (
          <button
            key={dept.id}
            type="button"
            onClick={() => handleSelect(dept.id)}
            className={`flex items-center gap-1.5 rounded-lg whitespace-nowrap transition-all cursor-pointer font-medium ${
              compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'
            } ${
              isSelected
                ? 'bg-surface-800 text-white border border-surface-700 shadow-xs font-semibold'
                : 'text-surface-400 hover:text-surface-200 hover:bg-surface-850/60'
            }`}
          >
            <span>{dept.label}</span>
            {count !== undefined && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  isSelected ? 'bg-primary-500/20 text-primary-300 font-bold' : 'bg-surface-800 text-surface-400'
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

