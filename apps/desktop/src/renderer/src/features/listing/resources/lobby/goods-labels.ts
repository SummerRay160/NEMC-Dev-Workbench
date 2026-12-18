import { useI18n } from 'vue-i18n'
import type { GoodsGroup } from '../../../../../../shared/dto/resources'

// 付费类型代码到中文名称的映射；没有映射的代码原样显示
const CHARGE_KEYS: Readonly<Record<string, string>> = {
  mods: 'mods',
  'multiplayer world commodity': 'multiplayerWorld'
}

const PRICE_TYPES = ['diamond', 'point', 'free', 'nosale', 'gift']

/** 商品价格、定价类型、付费类型与分类名称的显示。 */
export function useGoodsLabels() {
  const { t } = useI18n()

  function priceTypeTitle(type: string): string {
    return PRICE_TYPES.includes(type) ? t(`resources.price.types.${type}`) : type
  }

  function price(goods: { price: number; priceType: string }): string {
    if (goods.priceType === 'diamond') return t('resources.price.diamond', { n: goods.price })
    if (goods.priceType === 'point') return t('resources.price.point', { n: goods.price })
    return priceTypeTitle(goods.priceType)
  }

  function chargeType(code: string): string {
    const key = CHARGE_KEYS[code]
    return key ? `${code} (${t(`resources.lobby.chargeTypes.${key}`)})` : code
  }

  const groupName = (groups: readonly GoodsGroup[], id: string): string =>
    groups.find((g) => g.id === id)?.name ?? ''

  return { priceTypeTitle, price, chargeType, groupName }
}

/** 承接礼包商品不能下架、不能删除。 */
export const isGift = (goods: { priceType: string }): boolean => goods.priceType === 'gift'
