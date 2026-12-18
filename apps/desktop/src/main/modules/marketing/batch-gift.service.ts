import type { BatchGiftLine } from '@workbench/nemc-api'
import { isOk, type Result } from '@workbench/shared'
import type { BatchGiftCreated } from '../../../shared/dto/marketing'
import type { FileDialogs } from '../../infra/file-dialogs'
import type { MarketingService } from './marketing.service'

const CSV_MAX_BYTES = 20 * 1024 * 1024
// Excel 靠 BOM 识别 UTF-8
const BOM = String.fromCharCode(0xfeff)

const LINE_STATUS_TEXT: Readonly<Record<BatchGiftLine['status'], string>> = {
  pending: '待处理',
  success: '成功',
  alreadyOwned: '已拥有 (跳过)',
  uidNotFound: 'UID 不存在',
  failed: '失败',
  timeout: '发货结果未知',
  unknown: '未知'
}

const cell = (value: string | number): string => {
  const s = String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 与网页端导出一致：UTF-8 带 BOM，表头为中文。 */
export function detailCsv(lines: readonly BatchGiftLine[]): Uint8Array {
  const header = '玩家uid,模组id,模组名称,单价(钻石),折扣,折后价(钻石),状态,失败原因'
  const rows = lines.map((l) =>
    [
      l.playerUid,
      l.itemId,
      l.itemName,
      l.price,
      l.discount,
      l.finalPrice,
      LINE_STATUS_TEXT[l.status],
      l.failReason
    ]
      .map(cell)
      .join(',')
  )
  return new TextEncoder().encode(`${BOM}${[header, ...rows].join('\n')}\n`)
}

export interface BatchGiftPageService {
  saveTemplate(): Promise<Result<{ path: string }>>
  exportDetail(orderId: string): Promise<Result<{ path: string }>>
  /** 选择 CSV → 上传到文件服务 → 创建待支付订单（不扣款）。 */
  create(): Promise<Result<BatchGiftCreated>>
}

export function createBatchGiftPageService(
  marketing: MarketingService,
  dialogs: FileDialogs
): BatchGiftPageService {
  return {
    async saveTemplate() {
      const file = await marketing.read((client) => client.batchGift.template())
      if (!isOk(file)) return file
      return dialogs.save(file.value.fileName || '批量赠送导入模板.csv', file.value.bytes)
    },
    async exportDetail(orderId) {
      const detail = await marketing.read((client) => client.batchGift.detail(orderId))
      if (!isOk(detail)) return detail
      return dialogs.save(`订单明细_${orderId}.csv`, detailCsv(detail.value.lines))
    },
    async create() {
      const picked = await dialogs.pick({
        title: 'orderFile',
        extensions: ['csv'],
        maxBytes: CSV_MAX_BYTES
      })
      if (!isOk(picked)) return picked
      const uploaded = await marketing.write('getFilepick', (client) =>
        client.files.upload(new Blob([picked.value.bytes], { type: 'text/csv' }), {
          fileType: 'csv',
          secure: false,
          fileName: picked.value.name
        })
      )
      if (!isOk(uploaded)) return uploaded
      return marketing.write('createBatchGiftOrder', (client) =>
        client.batchGift.createOrder(uploaded.value.url)
      )
    }
  }
}
