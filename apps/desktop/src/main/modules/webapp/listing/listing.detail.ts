import type { ListingConsts, ListingDetail, NemcClient } from '@workbench/nemc-api'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { ListingDetailView, UploadedAttachment } from '../../../../shared/dto/listing'
import { htmlToText } from '../../../infra/html-text'
import { safeImageUrl } from '../../../infra/image-url'
import { cleanRichHtml } from '../../../infra/rich-html-clean'
import type { WebappContext } from '../webapp.context'

const EMPTY_CONSTS: ListingConsts = {
  types: {},
  subTypes: {},
  secondTypes: {},
  labels: {},
  slots: [],
  rarities: {},
  lobbyTags: {},
  bodyTypes: {}
}

// 名称表里找不到时显示原始编号，避免整行空白
const nameIn = (table: Readonly<Record<number, string>>, id: number): string =>
  id ? (table[id] ?? String(id)) : ''

function names(detail: ListingDetail, consts: ListingConsts): ListingDetailView['names'] {
  return {
    type: nameIn(consts.types, detail.type),
    subType: nameIn(consts.subTypes, detail.subType),
    secondType: nameIn(consts.secondTypes, detail.secondType),
    labels: detail.labels.map((id) => nameIn(consts.labels, id)),
    rarity: nameIn(consts.rarities, detail.rarity),
    lobbyTags: detail.lobbyTags.map((id) => nameIn(consts.lobbyTags, id)),
    bodyType: detail.bodyType
      ? (consts.bodyTypes[detail.subType]?.[detail.bodyType] ?? detail.bodyType)
      : ''
  }
}

/** 图片集：非会员商品去掉会员角标槽位（id 7），标题取 mc_consts 的槽位名。 */
function images(detail: ListingDetail, consts: ListingConsts): ListingDetailView['images'] {
  const titles = new Map(consts.slots.map((s) => [s.id, s.title]))
  return detail.images
    .filter((image) => detail.vipOnly || image.slotId !== 7)
    .map((image) => ({
      title: titles.get(image.slotId) ?? String(image.slotId),
      url: safeImageUrl(image.url)
    }))
    .filter((image) => image.url)
}

function toView(
  detail: ListingDetail,
  consts: ListingConsts,
  extra: Pick<ListingDetailView, 'account' | 'priceRankSwitch' | 'rank'>
): ListingDetailView {
  const { infoHtml, proofImageUrl, bannerUrl, videos, ...rest } = detail
  const cleanedInfoHtml = cleanRichHtml(infoHtml)
  return {
    ...rest,
    ...extra,
    info: htmlToText(cleanedInfoHtml),
    infoHtml: cleanedInfoHtml,
    proofImageUrl: safeImageUrl(proofImageUrl),
    bannerUrl: safeImageUrl(bannerUrl),
    images: images(detail, consts),
    // 视频与封面同样只接受平台 CDN 的 https 地址
    videos: videos
      .filter((v) => v.size > 0)
      .map((v) => ({ url: safeImageUrl(v.url), coverUrl: safeImageUrl(v.coverUrl) }))
      .filter((v) => v.url),
    names: names(detail, consts)
  }
}

export async function detailView(
  client: NemcClient,
  id: string
): Promise<Result<ListingDetailView>> {
  const [detail, consts, account, price] = await Promise.all([
    client.listing.detail(id),
    client.listing.consts(),
    client.listing.account(),
    client.listing.priceSetting()
  ])
  if (!isOk(detail)) return detail
  if (!isOk(account)) return account
  const ranks = isOk(price) ? price.value.ranks : []
  const index = detail.value.price.priceRank
  const current = index >= 0 ? ranks[index] : undefined
  return ok(
    toView(detail.value, isOk(consts) ? consts.value : EMPTY_CONSTS, {
      account: account.value,
      priceRankSwitch: isOk(price) && price.value.rankSwitch,
      rank: current ? { index: index + 1, price: current.price } : null
    })
  )
}

const MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg'
}

/** 性能优化服务的附件：png/jpg/jpeg，不超过 10MB，经系统对话框选择后上传。 */
export async function pickAttachment(ctx: WebappContext): Promise<Result<UploadedAttachment>> {
  const picked = await ctx.deps.dialogs.pick({
    title: 'attachmentImage',
    extensions: ['png', 'jpg', 'jpeg'],
    maxBytes: 10 * 1024 * 1024
  })
  if (!isOk(picked)) return picked
  const { name, bytes } = picked.value
  const type = MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? ''
  const uploaded = await ctx.gate.write('getFilepick', (client) =>
    client.files.upload(new Blob([bytes], { type }), {
      fileType: 'image',
      secure: false,
      fileName: name
    })
  )
  if (!isOk(uploaded)) return uploaded
  if (!uploaded.value.url) return fail('unknown', '上传结果缺少地址')
  return ok({ name, url: uploaded.value.url, previewUrl: safeImageUrl(uploaded.value.url) })
}
