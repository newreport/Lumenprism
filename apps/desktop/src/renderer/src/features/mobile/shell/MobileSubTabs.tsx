import { TouchSubTabs } from '../../touch-shared/ui'

export interface MobileSubTab<T extends string> {
  value: T
  label: string
}

/**
 * 手机二级子页胶囊条（v20 适配层）。
 *
 * 契约保留：data-lp-subtabs、data-subtab="<value>"、data-subtab-value、
 * data-testid；视觉走 TouchSubTabs（lp-t-subtabs），同时保留旧
 * lp-v17-subtabs 类名让历史布局钩子继续命中。
 */
export function MobileSubTabs<T extends string>({
  value,
  options,
  onChange,
  label,
  testId,
  dataKey
}: {
  value: T
  options: ReadonlyArray<MobileSubTab<T>>
  onChange: (value: T) => void
  label: string
  testId?: string
  dataKey?: string
}): JSX.Element {
  return (
    <TouchSubTabs
      value={value}
      options={options}
      onChange={onChange}
      label={label}
      testId={testId}
      dataKey={dataKey}
      className="lp-v17-subtabs"
    />
  )
}
