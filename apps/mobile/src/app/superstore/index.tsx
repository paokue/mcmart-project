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
import { Button, LoadError, Loading, Pill, SectionTitle } from '@/components/ui';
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

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: ss.name }} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]} refreshControl={<RefreshControl refreshing={home.isRefetching} onRefresh={refresh} tintColor={theme.primary} />}>
        <LinearGradient colors={['#14471a', '#2e7d32', '#43a047']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <View style={styles.row}>
            <Icon name="food" size={26} color="#ffffff" />
            <ThemedText type="subtitle" style={styles.white}>
              {ss.tagline}
            </ThemedText>
          </View>
          <ThemedText type="small" style={styles.whiteSoft}>
            {ss.intro}
          </ThemedText>
          <View style={[styles.countdown, { backgroundColor: 'rgba(255,255,255,0.16)' }]}>
            <Icon name="clock" size={16} color="#ffffff" />
            <ThemedText type="smallBold" style={styles.white}>
              {h.enabled && h.next ? fill(ss.countdown, { time: timeLeft(h.next.cutoffAt), day: dayLabel(ss, h.next.day) }) : ss.closedNow}
            </ThemedText>
          </View>
          <View style={styles.chips}>
            {[fill(ss.minOrder, { amount: money(h.rules.minOrder) }), h.rules.freeDeliveryOver !== null && fill(ss.freeOver, { amount: money(h.rules.freeDeliveryOver) }), ss.onlineOnly, h.rules.serviceArea && fill(ss.onlyIn, { areas: provinceNames(h.rules.serviceArea, locale) })]
              .filter(Boolean)
              .map((label) => (
                <View key={label as string} style={styles.chip}>
                  <ThemedText type="caption" style={styles.white}>
                    {label}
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
            <SectionTitle title={ss.baskets} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
              {h.baskets.map((b) => (
                <View key={b.id} style={[styles.basket, styles.shadow, { backgroundColor: theme.card }]}>
                  {b.imageUrl ? <Image source={b.imageUrl} style={styles.basketImg} contentFit="cover" /> : <View style={[styles.basketImg, styles.center, { backgroundColor: theme.primarySoft }]}><Icon name="bag" size={28} color={theme.primary} /></View>}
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
                        <Icon name="add" size={14} color="#ffffff" />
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
            <SectionTitle title={`👥 ${ss.groupDeals}`} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
              {h.groupDeals.map((p) => (
                <ProductTile key={p.id} product={p} shopSlug={h.shop.slug} width={170} />
              ))}
            </ScrollView>
          </View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
          <Pill label={ss.all} selected={category === null} onPress={() => setCategory(null)} />
          {h.categories.map((c) => (
            <Pill key={c.id} label={localized(c.name, locale)} selected={main?.id === c.id} onPress={() => setCategory(c.id)} />
          ))}
        </ScrollView>
        {main && main.children.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
            <Pill label={ss.all} selected={category === main.id} onPress={() => setCategory(main.id)} />
            {main.children.map((c) => (
              <Pill key={c.id} label={localized(c.name, locale)} selected={category === c.id} onPress={() => setCategory(c.id)} />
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
  return (
    <Pressable
      onPress={() => router.push(`/product/${shopSlug}/${p.slug}`)}
      style={({ pressed }) => [styles.tile, styles.shadow, width ? { width } : styles.half, { backgroundColor: theme.card, borderColor: pressed ? theme.primary : 'transparent' }]}>
      <View style={[styles.tileImg, { backgroundColor: theme.backgroundElement }]}>
        {p.imageUrl && <Image source={p.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" />}
        <View style={styles.badges}>
          {p.keepCold && <Badge label={`❄ ${ss.cold}`} color="#0369a1" />}
          {p.soldByWeight && <Badge label={ss.weighed} color="#b45309" />}
          {p.rewardPoints > 0 && <Badge label={fill(ss.pointsBadge, { n: p.rewardPoints })} color={theme.primary} />}
        </View>
      </View>
      <View style={styles.tileBody}>
        <ThemedText type="small" numberOfLines={2}>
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
        <Button
          label={p.inStock ? ss.add : ss.outOfStock}
          icon={p.inStock ? 'add' : undefined}
          size="sm"
          disabled={!p.inStock || add.isPending}
          onPress={() => (customer ? add.mutate({ productId: p.id, variantId: null, quantity: 1 }) : router.push('/login'))}
        />
      </View>
    </Pressable>
  );
}

function Badge({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: color }]}>
      <ThemedText type="caption" style={styles.whiteBold}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: Spacing.three, gap: Spacing.three },
  hero: { borderRadius: Radius.lg, padding: Spacing.three, gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  center: { alignItems: 'center', justifyContent: 'center' },
  white: { color: '#ffffff' },
  whiteBold: { color: '#ffffff', fontWeight: '700' },
  whiteSoft: { color: 'rgba(255,255,255,0.88)' },
  countdown: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: Spacing.three, paddingVertical: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', paddingHorizontal: Spacing.two, paddingVertical: 2 },
  section: { gap: Spacing.two },
  hRow: { gap: Spacing.two, paddingRight: Spacing.three },
  basket: { width: 240, borderRadius: Radius.md, overflow: 'hidden' },
  // A small shadow instead of a border (the tile turns green when pressed).
  shadow: { shadowColor: '#000000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  basketImg: { width: '100%', height: 100 },
  basketBody: { padding: Spacing.two, gap: 4 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: Spacing.two, paddingVertical: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  half: { width: '48.5%' },
  tile: { borderRadius: Radius.md, borderWidth: 1.5, overflow: 'hidden' },
  tileImg: { width: '100%', aspectRatio: 1 },
  tileBody: { padding: Spacing.two, gap: 4 },
  badges: { position: 'absolute', top: 6, left: 6, gap: 4 },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingHorizontal: Spacing.three, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', marginVertical: 3 },
  fill: { height: 5, borderRadius: 3 },
});
