import { useState, useEffect } from 'react';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import type { BusinessDepartment } from '../../types/product';
import { CategoryIcon } from './CategoryIcon';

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
  showAllOption: _showAllOption = false,
  allLabel: _allLabel = 'All Businesses',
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

  // Automatically default to the first business so All Businesses is removed consistently everywhere
  useEffect(() => {
    if ((selectedBusiness === 'all' || !selectedBusiness) && departments.length > 0) {
      if (onChange) onChange(departments[0].id);
      if (onSelectBusiness) onSelectBusiness(departments[0].id);
    }
  }, [selectedBusiness, departments, onChange, onSelectBusiness]);

  return (
    <div className={`flex items-center gap-1 p-1 rounded-xl bg-surface-900 border border-surface-800 shadow-xs w-full overflow-hidden shrink-0 select-none ${className}`}>
      {departments.map((dept) => {
        const isSelected = selectedBusiness === dept.id;
        const count = counts?.[dept.id];

        return (
          <button
            key={dept.id}
            type="button"
            onClick={() => handleSelect(dept.id)}
            className={`flex-1 min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg whitespace-nowrap transition-all cursor-pointer font-medium ${
              compact ? 'px-1 sm:px-2.5 py-1 text-[11px] sm:text-xs' : 'px-1 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs'
            } ${
              isSelected
                ? 'bg-surface-800 text-white border border-surface-700 shadow-xs font-semibold'
                : 'text-surface-400 hover:text-surface-200 hover:bg-surface-850/60'
            }`}
          >
            <CategoryIcon name={dept.icon || dept.id || dept.label} className="hidden sm:block w-3.5 h-3.5 shrink-0 opacity-85" />
            <span className="truncate">{dept.label}</span>
            {count !== undefined && (
              <span
                className={`hidden sm:inline-block px-1.5 py-0.2 rounded-full text-[10px] font-mono shrink-0 ${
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

