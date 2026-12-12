import { t } from '@/lib/i18n'
import { NotesExportSection } from '@/components/InteropSettingsSection'
import { BackupSection } from '@/components/BackupSection'
import { SyncSection } from '@/components/SyncSection'

/**
 * 导入与导出。
 *
 * 用户口径：「设置挂资源改为导入与导出，备份与恢复移动到导入与导出」，
 * 第三批又把「多设备同步」从存储搬来这里 —— 它和备份共用同一套 WebDAV 地址，
 * 但职责不同，两条链路要摆在一起才讲得清分工（见 SettingsDock 里 transfer 组注释）。
 * 这一栏只放「把数据带出去 / 带回来」的事：笔记导出、全库备份与恢复、跨设备同步。
 * 书库文件的导入不走这里 —— 拖进窗口或「书库 → 管理书源」都在书架侧完成。
 */
export function TransferIoLeaf(): JSX.Element {
  return <NotesExportSection />
}

export function BackupLeaf(): JSX.Element {
  return <BackupSection />
}

export function TransferSyncLeaf(): JSX.Element {
  return (
    <>
      {/*
       * 分工说明只挂在「多设备同步」这一片上，不复制到「备份与恢复」：
       * 两片叶子在同一列里紧邻渲染，同一句话写两遍会变成噪音。
       * 位置也刚好在后面那片 —— 用户看完备份再看到这里，正好对上「两者有何不同」。
       */}
      <p
        data-testid="transfer-pair-note"
        className="mb-3 rounded-card border-2 border-ink-900 bg-accent-tint px-3 py-2 text-footnote leading-relaxed text-ink-700 shadow-hard-sm"
      >
        {t('settings.leaf.transfer.note')}
      </p>
      <SyncSection />
    </>
  )
}
