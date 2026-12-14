import { provinceNames } from '@talad/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Button, LoadError, Loading, Pill } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { CART_KEY, useCart, useCartActions } from '@/hooks/use-cart';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, localized } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { money } from '@/lib/format';
import { fill } from '@/lib/i18n';
import { dayLabel, mainCategory, superstoreError, timeLeft, useSuperstoreI18n, type SuperstoreHome, type SuperstoreProduct } from '@/lib/superstore';

/**
 * MC Superstore: fresh food bought at the market for everyone at once. The countdown to the
 * cut-off, buy again, weekly baskets, ready-made baskets, group deals, then every product.
 * `?weekly=<id>` (from the reminder push) puts that weekly basket in the cart and opens checkout.
 */
export default function SuperstoreScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { ss, locale } = useSuperstoreI18n();
  const { customer } = useAuth();
  const { weekly } = useLocalSearchParams<{ weekly?: string }>();
  const [category, setCategory] = useState<string | null>(null);
  const home = useQuery({ queryKey: ['superstore', 'home'], queryFn: () => api<SuperstoreHome>('/superstore') });
  const products = useQuery({
    queryKey: ['superstore', 'products', category],
    queryFn: () => api<{ items: SuperstoreProduct[] }>(`/superstore/products?pageSize=60${category ? `&categoryId=${category}` : ''}`),
  });
  const main = mainCategory(home.data?.categories ?? [], category);
  const cart = useCart();
  const shopId = home.data?.shop.id;
  const lines = cart.data?.shops.find((s) => s.shop.id === shopId)?.items ?? [];
  const subtotal = lines.filter((l) => l.available).reduce((n, l) => n + l.lineTotal, 0);
  const minOrder = home.data?.rules.minOrder ?? 0;
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: CART_KEY });
    void queryClient.invalidateQueries({ queryKey: ['superstore'] });
  };

  // The weekly reminder: fill the cart once and go to checkout.
  const filled = useRef(false);
  useEffect(() => {
    if (!weekly || !customer || filled.current) return;
    filled.current = true;
    void api<{ added: number; slotId: string }>(`/me/superstore/subscriptions/${weekly}/fill`, { method: 'POST' })
      .then((r) => {
        refresh();
        router.push({ pathname: '/superstore/checkout', params: { slot: r.slotId } });
      })
      .catch((e) => Alert.alert(superstoreError(ss, e instanceof ApiError ? e.code : undefined)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekly, customer]);

  async function quick(path: string) {
    if (!customer) return router.push('/login');
    try {
      const r = await api<{ added: number }>(path, { method: 'POST', body: {} });
      refresh();
      Alert.alert(fill(ss.added, { n: r.added }));
    } catch (e) {
      Alert.alert(superstoreError(ss, e instanceof ApiError ? e.code : undefined));
    }
  }

  if (home.isPending) return <Loading />;
  if (home.isError) return <LoadError onRetry={() => void home.refetch()} />;
  const h = home.data;

  const rules = [
    { icon: 'wallet' as const, label: fill(ss.minOrder, { amount: money(h.rules.minOrder) }) },
    h.rules.freeDeliveryOver !== null && { icon: 'truck' as const, label: fill(ss.freeOver, { amount: money(h.rules.freeDeliveryOver) }) },
    { icon: 'card' as const, label: ss.onlineOnly },
    h.rules.serviceArea && { icon: 'location' as const, label: fill(ss.onlyIn, { areas: provinceNames(h.rules.serviceArea, locale) }) },
  ].filter((r): r is { icon: 'wallet' | 'truck' | 'card' | 'location'; label: string } => !!r);

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: ss.name }} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 130 }]} refreshControl={<RefreshControl refreshing={home.isRefetching} onRefresh={refresh} tintColor={theme.primary} />}>
        <LinearGradient colors={['#1b5e20', '#43a047']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <View style={styles.heroBody}>
            <View style={styles.label}>
              <Icon name="food" size={12} color="#ffffff" />
              <ThemedText type="caption" style={styles.whiteBold}>
                {ss.name}
              </ThemedText>
            </View>
            <ThemedText style={styles.heroTitle}>{ss.tagline}</ThemedText>
            <ThemedText type="small" style={[styles.whiteSoft, styles.relaxed]}>
              {ss.intro}
            </ThemedText>
            <View style={styles.countdown}>
              <Icon name="clock" size={16} color="#ffffff" />
              <ThemedText type="smallBold" style={[styles.white, styles.flex]}>
                {h.enabled && h.next ? fill(ss.countdown, { time: timeLeft(h.next.cutoffAt), day: dayLabel(ss, h.next.day) }) : ss.closedNow}
              </ThemedText>
            </View>
          </View>
          <View style={styles.rules}>
            {rules.map((r) => (
              <View key={r.label} style={styles.rule}>
                <Icon name={r.icon} size={12} color="rgba(255,255,255,0.9)" />
                <ThemedText type="caption" style={styles.whiteSoft}>
                  {r.label}
                </ThemedText>
              </View>
            ))}
          </View>
        </LinearGradient>

        {customer && (
          <View style={styles.row}>
            <Button label={ss.buyAgain} icon="swap" variant="outline" size="sm" onPress={() => void quick('/me/superstore/buy-again')} style={styles.flex} />
            <Button label={ss.weekly} icon="clock" variant="outline" size="sm" onPress={() => router.push('/superstore/weekly')} style={styles.flex} />
          </View>
        )}

        {h.baskets.length > 0 && (
          <View style={styles.section}>
            <Heading icon="bag" title={ss.baskets} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
              {h.baskets.map((b) => (
                <View key={b.id} style={[styles.basket, styles.shadow, { backgroundColor: theme.card }]}>
                  {b.imageUrl ? (
                    <Image source={b.imageUrl} style={styles.basketImg} contentFit="cover" />
                  ) : (
                    <View style={[styles.basketImg, styles.center, { backgroundColor: theme.primarySoft }]}>
                      <Icon name="bag" size={20} color={theme.primary} />
                    </View>
                  )}
                  <View style={styles.basketBody}>
                    <ThemedText type="smallBold" numberOfLines={1}>
                      {locale === 'en' && b.nameEn ? b.nameEn : b.name}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary" numberOfLines={2}>
                      {b.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                    </ThemedText>
                    <View style={styles.between}>
                      <ThemedText type="smallBold" themeColor="primary">
                        {money(b.total)}
                      </ThemedText>
                      <Pressable accessibilityRole="button" onPress={() => void quick(`/me/superstore/baskets/${b.id}/add`)} style={[styles.addBtn, { backgroundColor: theme.primary }]}>
                        <Icon name="add" size={13} color="#ffffff" />
                        <ThemedText type="caption" style={styles.whiteBold}>
                          {ss.addBasket}
                        </ThemedText>
                      </Pressable>
                    </View>
                  </View>
                </View>
              ))}
            </ScrollView>
          </View>
        )}

        {h.groupDeals.length > 0 && (
          <View style={styles.section}>
            <Heading icon="users" title={ss.groupDeals} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
              {h.groupDeals.map((p) => (
                <ProductTile key={p.id} product={p} shopSlug={h.shop.slug} width={160} />
              ))}
            </ScrollView>
          </View>
        )}

        <View style={styles.section}>
          <Heading icon="food" title={ss.items} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
            <Pill label={ss.all} selected={category === null} onPress={() => setCategory(null)} />
            {h.categories.map((c) => (
              <Pill key={c.id} label={localized(c.name, locale)} selected={main?.id === c.id} onPress={() => setCategory(c.id)} />
            ))}
          </ScrollView>
          {main && main.children.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
              <SubChip label={ss.all} selected={category === main.id} onPress={() => setCategory(main.id)} />
              {main.children.map((c) => (
                <SubChip key={c.id} label={localized(c.name, locale)} selected={category === c.id} onPress={() => setCategory(c.id)} />
              ))}
            </ScrollView>
          )}
          {products.isPending ? (
            <Loading />
          ) : (
            <View style={styles.grid}>
              {products.data?.items.map((p) => (
                <ProductTile key={p.id} product={p} shopSlug={h.shop.slug} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {lines.length > 0 && (
        <View style={[styles.bar, { backgroundColor: theme.card, borderTopColor: theme.border, paddingBottom: insets.bottom + Spacing.two }]}>
          <View style={styles.flex}>
            <ThemedText type="caption" themeColor="textSecondary">
              {ss.basket} · {lines.length}
            </ThemedText>
            <ThemedText type="subtitle" themeColor="primary">
              {money(subtotal)}
            </ThemedText>
            <View style={[styles.track, { backgroundColor: theme.backgroundElement }]}>
              <View style={[styles.fill, { backgroundColor: theme.primary, width: `${Math.min(100, minOrder ? (subtotal / minOrder) * 100 : 100)}%` }]} />
            </View>
            <ThemedText type="caption" themeColor={subtotal >= minOrder ? 'primary' : 'textSecondary'}>
              {subtotal >= minOrder ? ss.basketReady : fill(ss.basketShort, { amount: money(minOrder - subtotal) })}
            </ThemedText>
          </View>
          <Button label={ss.goCheckout} onPress={() => router.push('/superstore/checkout')} />
        </View>
      )}
    </View>
  );
}

/** A Superstore product: photo, price per unit, weighed / cold, group price progress, and Add. */
function ProductTile({ product: p, shopSlug, width }: { product: SuperstoreProduct; shopSlug: string; width?: number }) {
  const theme = useTheme();
  const router = useRouter();
  const { ss, locale } = useSuperstoreI18n();
  const { customer } = useAuth();
  const { add } = useCartActions();
  const unit = localized(p.unit.name, locale);
  const g = p.group;
  const disabled = !p.inStock || add.isPending;
  return (
    <Pressable
      onPress={() => router.push(`/product/${shopSlug}/${p.slug}`)}
      style={({ pressed }) => [styles.tile, styles.shadow, width ? { width } : styles.half, { backgroundColor: theme.card, opacity: pressed ? 0.85 : 1 }]}>
      <View style={[styles.tileImg, { backgroundColor: theme.backgroundElement }]}>
        {p.imageUrl && <Image source={p.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" />}
        <View style={styles.badges}>
          {p.keepCold && <Badge label={`❄ ${ss.cold}`} color="rgba(3,105,161,0.9)" />}
          {p.soldByWeight && <Badge label={ss.weighed} color="rgba(180,83,9,0.9)" />}
          {p.rewardPoints > 0 && <Badge label={fill(ss.pointsBadge, { n: p.rewardPoints })} color={theme.primary} />}
        </View>
      </View>
      <View style={styles.tileBody}>
        <ThemedText type="small" numberOfLines={2} style={styles.tileName}>
          {p.name}
        </ThemedText>
        <ThemedText type="smallBold" themeColor="primary">
          {money(g ? g.price : p.price)}{' '}
          <ThemedText type="caption" themeColor="textSecondary">
            {fill(ss.perUnit, { unit })}
          </ThemedText>
        </ThemedText>
        {g && (
          <>
            <ThemedText type="caption" themeColor="textSecondary">
              {fill(ss.groupOrdered, { n: g.ordered, unit })}
            </ThemedText>
            {g.next && (
              <ThemedText type="caption" themeColor="sale">
                {fill(ss.groupNext, { n: g.next.more, unit, price: money(g.next.price) })}
              </ThemedText>
            )}
          </>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => (customer ? add.mutate({ productId: p.id, variantId: null, quantity: 1 }) : router.push('/login'))}
          style={[styles.tileAdd, { backgroundColor: disabled ? theme.backgroundElement : theme.primarySoft }]}>
          {p.inStock && <Icon name="add" size={12} color={theme.primary} />}
          <ThemedText type="caption" style={{ color: disabled ? theme.textSecondary : theme.primary, fontWeight: '700' }}>
            {p.inStock ? ss.add : ss.outOfStock}
          </ThemedText>
        </Pressable>
      </View>
    </Pressable>
  );
}

/** A section heading: a small icon in a soft square, then the title. */
function Heading({ icon, title }: { icon: 'bag' | 'users' | 'food'; title: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { gap: 6 }]}>
      <Icon name={icon} size={15} color={theme.primary} />
      <ThemedText type="smallBold" style={styles.heading}>
        {title}
      </ThemedText>
    </View>
  );
}

/** A subcategory chip: smaller and lighter than the main category pills above it. */
function SubChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.subChip, { borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.primarySoft : theme.card }]}>
      <ThemedText type="caption" style={{ color: selected ? theme.primary : theme.text, fontWeight: selected ? '700' : '500' }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

function Badge({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: color }]}>
      <ThemedText type="caption" style={[styles.whiteBold, { fontSize: 10, lineHeight: 16 }]}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: Spacing.three, gap: Spacing.four },
  hero: { borderRadius: Radius.lg, overflow: 'hidden' },
  heroBody: { padding: Spacing.three, gap: Spacing.two },
  label: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: Spacing.two, paddingVertical: 1 },
  heroTitle: { color: '#ffffff', fontSize: 17, lineHeight: 26, fontWeight: '700' },
  relaxed: { lineHeight: 22 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  center: { alignItems: 'center', justifyContent: 'center' },
  white: { color: '#ffffff' },
  whiteBold: { color: '#ffffff', fontWeight: '700' },
  whiteSoft: { color: 'rgba(255,255,255,0.88)' },
  countdown: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginTop: Spacing.one, borderRadius: Radius.md, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.12)', padding: Spacing.two },
  rules: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.three, rowGap: Spacing.one, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two + 2, backgroundColor: 'rgba(0,0,0,0.12)', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.2)' },
  rule: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  section: { gap: Spacing.two + 4 },
  heading: { fontSize: 15, lineHeight: 22 },
  // A soft shadow instead of a border.
  shadow: { shadowColor: '#000000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  hRow: { gap: Spacing.two, paddingRight: Spacing.three },
  subChip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: Spacing.two + 4, paddingVertical: 3 },
  basket: { width: 270, flexDirection: 'row', gap: Spacing.two + 2, borderRadius: Radius.lg, padding: Spacing.two + 2 },
  basketImg: { width: 68, height: 68, borderRadius: Radius.md },
  basketBody: { flex: 1, gap: 2 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 999, paddingHorizontal: Spacing.two + 2, paddingVertical: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: Spacing.two + 4 },
  half: { width: '48.5%' },
  tile: { borderRadius: Radius.lg, overflow: 'hidden' },
  tileImg: { width: '100%', aspectRatio: 1 },
  tileBody: { padding: Spacing.two + 2, gap: 4, flex: 1 },
  tileName: { minHeight: 40 },
  tileAdd: { marginTop: 'auto', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, height: 32, borderRadius: 999 },
  badges: { position: 'absolute', top: 6, left: 6, alignItems: 'flex-start', gap: 4 },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingHorizontal: Spacing.three, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', marginVertical: 3 },
  fill: { height: 5, borderRadius: 3 },
});
