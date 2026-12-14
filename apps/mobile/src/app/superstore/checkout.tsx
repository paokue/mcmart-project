import { MAX_PAYMENT_SLIPS, pinInServiceArea, provinceNames } from '@talad/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icon';
import { KeyboardAvoid } from '@/components/keyboard-avoid';
import { Notice } from '@/components/order/notice';
import { SlipPicker, TransferPanel, useAskPhoto } from '@/components/order/payment';
import { Sheet } from '@/components/seller/sheet';
import { Stepper } from '@/components/stepper';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, EmptyState, LoadError, Loading } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { CART_KEY } from '@/hooks/use-cart';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, localized, upload, type AddressItem } from '@/lib/api';
import { money } from '@/lib/format';
import { fill } from '@/lib/i18n';
import type { LocalFile } from '@/lib/orders';
import { ADDRESSES_KEY } from '@/lib/query-keys';
import { dayLabel, superstoreError, useSuperstoreI18n, type SuperstoreQuote } from '@/lib/superstore';

type Slip = LocalFile & { key: string | null; uploading: boolean; failed: boolean; amount: number };

/**
 * Superstore checkout: its items (with a note and a sold-out choice each), where (an address or
 * the phone's current location), the delivery day and time slot, the rules to accept, then a
 * transfer to MC Mart with its slip. No cash on delivery.
 */
export default function SuperstoreCheckoutScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const askPhoto = useAskPhoto();
  const { ss, locale } = useSuperstoreI18n();
  const { slot: slotParam } = useLocalSearchParams<{ slot?: string }>();

  const addresses = useQuery({ queryKey: ADDRESSES_KEY, queryFn: () => api<AddressItem[]>('/me/addresses') });
  const [addressId, setAddressId] = useState<string | null>(null);
  const [day, setDay] = useState<string | undefined>();
  const [slotId, setSlotId] = useState<string | undefined>(slotParam);
  const [version, setVersion] = useState(0);
  const selection = { ...(addressId && { addressId }), ...(day && { day }), ...(slotId && { slotId }) };
  const quoteQuery = useQuery({
    queryKey: ['superstore', 'quote', selection, version],
    queryFn: () => api<SuperstoreQuote>('/me/superstore/checkout/quote', { method: 'POST', body: selection }),
    placeholderData: keepPreviousData,
  });
  const q = quoteQuery.data;
  const requoting = quoteQuery.isFetching;

  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [slips, setSlips] = useState<Slip[]>([]);
  const [picking, setPicking] = useState(false);
  const [addressSheet, setAddressSheet] = useState(false);
  const [picker, setPicker] = useState<'day' | 'time' | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const [error, setError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState<{ number: string; day: string; slot: string } | null>(null);
  // Set when "pay" is pressed with something missing: the payment and terms then turn red too.
  const [tried, setTried] = useState(false);
  // Where each card sits in the scroll view, to jump to the first one with a problem.
  const [spots] = useState<Partial<Record<Spot, number>>>(() => ({}));
  const spot = (key: Spot) => ({ onLayout: (e: { nativeEvent: { layout: { y: number } } }) => (spots[key] = e.nativeEvent.layout.y) });

  // Back from editing or adding an address: price the delivery again.
  const refocused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (refocused.current) setVersion((v) => v + 1);
      refocused.current = true;
    }, []),
  );

  const requote = () => setVersion((v) => v + 1);
  const fail = (e: unknown) => setError(superstoreError(ss, e instanceof ApiError ? e.code : undefined));

  async function locate() {
    setLocating(true);
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) return setError(ss.locateFailed);
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const round = (n: number) => Math.round(n * 1e6) / 1e6;
      setHere({ latitude: round(pos.coords.latitude), longitude: round(pos.coords.longitude) });
      setError(null);
    } catch {
      setError(ss.locateFailed);
    } finally {
      setLocating(false);
    }
  }

  async function setQuantity(id: string, quantity: number) {
    try {
      await api(`/me/cart/items/${id}`, { method: 'PATCH', body: { quantity } });
      void queryClient.invalidateQueries({ queryKey: CART_KEY });
    } catch (e) {
      fail(e);
    }
    requote();
  }

  /** Takes a line out of the basket; the last one leaves the empty-basket screen. */
  async function removeLine(id: string) {
    setRemoving(id);
    try {
      await api(`/me/cart/items/${id}`, { method: 'DELETE' });
      void queryClient.invalidateQueries({ queryKey: CART_KEY });
    } catch (e) {
      fail(e);
    }
    setRemoving(null);
    requote();
  }

  async function saveLine(id: string, body: { note?: string; substitute?: boolean }) {
    try {
      await api(`/me/superstore/cart/${id}`, { method: 'PATCH', body });
      requote();
    } catch (e) {
      fail(e);
    }
  }

  async function addSlip() {
    if (!q) return;
    setPicking(true);
    const file = await askPhoto();
    setPicking(false);
    if (!file) return;
    const amount = q.total;
    setSlips((list) => [...list.filter((s) => s.amount === amount), { ...file, key: null, uploading: true, failed: false, amount }]);
    let key: string | null = null;
    try {
      key = (await upload<{ slipKey: string }>('/me/checkout/slips', 'file', file)).slipKey;
    } catch (e) {
      fail(e);
    }
    setSlips((list) => list.map((s) => (s.uri === file.uri ? { ...s, key, uploading: false, failed: !key } : s)));
  }

  const current = slips.filter((s) => s.amount === q?.total);
  const slipKeys = current.flatMap((s) => (s.key ? [s.key] : []));
  const slipsMissing = !slipKeys.length || current.some((s) => !s.key);
  const sel = q?.selected;
  const daySlots = q?.days.find((d) => d.day === sel?.day)?.slots ?? [];
  const addressPin = q?.address?.latitude != null && q.address.longitude != null ? { latitude: q.address.latitude, longitude: q.address.longitude } : null;
  const pin = here ?? addressPin;
  const hasPin = !!pin;
  // Checked here too so a live location far away is caught before paying.
  const pinOutside = !!pin && !!q?.pinLimit && !pinInServiceArea(q.pinLimit, pin);

  async function place() {
    if (!q || !q.address || !sel) return;
    setError(null);
    setPlacing(true);
    try {
      if (weekly) {
        const weekday = new Date(`${sel.day}T00:00:00Z`).getUTCDay();
        await api('/me/superstore/subscriptions', { method: 'POST', body: { weekday, slotId: sel.slotId } }).catch(() => undefined);
      }
      const res = await api<{ shopOrders: string[]; day: string; slot: string }>('/me/superstore/checkout', {
        method: 'POST',
        body: {
          addressId: q.address.id,
          day: sel.day,
          slotId: sel.slotId,
          ...(here && here),
          expectedTotal: q.total,
          slipKeys,
          acceptTerms: true,
        },
      });
      void queryClient.invalidateQueries({ queryKey: CART_KEY });
      void queryClient.invalidateQueries({ queryKey: ['me', 'orders'] });
      setPlaced({ number: res.shopOrders[0]!, day: res.day, slot: res.slot });
    } catch (e) {
      fail(e);
      requote();
    } finally {
      setPlacing(false);
    }
  }

  if (placed)
    return (
      <View style={[styles.flex, styles.center, styles.pad, { backgroundColor: theme.background }]}>
        <Stack.Screen options={{ title: ss.checkout }} />
        <View style={[styles.done, { backgroundColor: theme.primarySoft }]}>
          <Icon name="check" size={40} color={theme.primary} strokeWidth={3} />
        </View>
        <ThemedText type="subtitle">{ss.placedTitle}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary" style={styles.centerText}>
          {fill(ss.placedBody, { day: dayLabel(ss, placed.day), slot: placed.slot })}
        </ThemedText>
        <Button label={ss.viewOrder} onPress={() => router.replace(`/orders/${placed.number}`)} />
      </View>
    );

  if (quoteQuery.isPending || addresses.isPending) return <Loading />;
  if (!q) return <LoadError onRetry={() => void quoteQuery.refetch()} />;
  if (!q.lines.length)
    return <EmptyState icon="bag" title={ss.emptyBasket} action={<Button label={ss.name} onPress={() => router.replace('/superstore')} />} />;

  const dim = requoting ? styles.dim : undefined;
  // Which card has a problem: it gets a red border and says why.
  const basketError = q.issues.length > 0 ? ss.errors.CART_CHANGED : q.short > 0 ? fill(ss.basketShort, { amount: money(q.short) }) : null;
  const addressError = !q.address
    ? ss.addressNeeded
    : q.outsideArea
      ? q.serviceArea
        ? fill(ss.outsideAreaIn, { areas: provinceNames(q.serviceArea, locale) })
        : ss.outsideArea
      : pinOutside && q.pinLimit
        ? fill(ss.pinOutside, { km: q.pinLimit.radiusKm })
        : !hasPin
          ? ss.pinNeeded
          : null;
  const slotError = !sel ? ss.slotNeeded : null;
  const slipError = tried && slipsMissing ? ss.slipRequired : null;
  const termsError = tried && !accepted ? ss.termsNeeded : null;
  const blocked = !q.enabled || !!basketError || !!addressError || !!slotError || !accepted || slipsMissing || !q.transferAvailable;
  const firstError: Spot | null = basketError ? 'basket' : addressError ? 'address' : slotError ? 'time' : slipsMissing ? 'pay' : !accepted ? 'terms' : null;
  // Only a red border: the card keeps its background so the text stays readable.
  const bad = (on: unknown) => (on ? { borderColor: theme.sale, borderWidth: 1, backgroundColor: theme.card } : undefined);

  function pay() {
    if (blocked) {
      setTried(true);
      const y = firstError ? spots[firstError] : undefined;
      if (y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - Spacing.three), animated: true });
      return;
    }
    void place();
  }

  return (
    <KeyboardAvoid bottomInset={insets.bottom} style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: ss.checkout }} />
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!q.enabled && (
          <Notice tone="red" icon="alert">
            {ss.closedNow}
          </Notice>
        )}

        <View {...spot('basket')}>
        <Card style={[styles.flush, bad(basketError)]}>
          {q.lines.map((l, i) => (
            <View key={l.id} style={[styles.line, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }, !l.available && styles.dim]}>
              <View style={styles.row}>
                <View style={[styles.thumb, { backgroundColor: theme.backgroundElement }]}>{l.imageUrl && <Image source={l.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" />}</View>
                <View style={[styles.flex, styles.gapXs]}>
                  <View style={[styles.row, styles.top]}>
                    <ThemedText type="small" numberOfLines={2} style={styles.flex}>
                      {l.keepCold ? '❄ ' : ''}
                      {l.name}
                    </ThemedText>
                    <Pressable accessibilityRole="button" accessibilityLabel={ss.remove} disabled={removing === l.id} onPress={() => void removeLine(l.id)} hitSlop={8} style={styles.trash}>
                      {removing === l.id ? <ActivityIndicator size="small" color={theme.textSecondary} /> : <Icon name="trash" size={17} color={theme.textSecondary} />}
                    </Pressable>
                  </View>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {money(l.unitPrice)} {fill(ss.perUnit, { unit: localized(l.unit.name, locale) })}
                    {l.soldByWeight ? ` · ${ss.weighed}` : ''}
                  </ThemedText>
                  {l.rewardPoints > 0 && (
                    <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                      {fill(ss.pointsBadge, { n: l.rewardPoints })}
                    </ThemedText>
                  )}
                  <View style={styles.between}>
                    <Stepper value={l.quantity} max={Math.max(1, l.stock)} disabled={requoting || !l.available} onChange={(n) => void setQuantity(l.id, n)} />
                    <ThemedText type="smallBold" style={dim}>
                      {money(l.lineTotal)}
                    </ThemedText>
                  </View>
                </View>
              </View>
              <TextInput
                value={notes[l.id] ?? l.note ?? ''}
                onChangeText={(v) => setNotes((n) => ({ ...n, [l.id]: v }))}
                onBlur={() => notes[l.id] !== undefined && notes[l.id] !== (l.note ?? '') && void saveLine(l.id, { note: notes[l.id] })}
                placeholder={ss.notePlaceholder}
                placeholderTextColor={theme.textSecondary}
                maxLength={200}
                style={[styles.input, { color: theme.text, borderColor: theme.border }, !(notes[l.id] ?? l.note) && styles.placeholder]}
              />
              <View style={styles.row}>
                <ThemedText type="caption" themeColor="textSecondary">
                  {ss.ifSoldOut}
                </ThemedText>
                <Toggle active={l.substitute} label={ss.substituteYes} onPress={() => !l.substitute && void saveLine(l.id, { substitute: true })} />
                <Toggle active={!l.substitute} label={ss.substituteNo} onPress={() => l.substitute && void saveLine(l.id, { substitute: false })} />
              </View>
            </View>
          ))}
          {basketError && (
            <View style={styles.lineError}>
              <ErrorText>{basketError}</ErrorText>
            </View>
          )}
        </Card>
        </View>

        <View {...spot('address')}>
        <Card style={[styles.card, bad(addressError)]}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Title icon="location">{ss.where}</Title>
            </View>
            <Pressable accessibilityRole="button" disabled={locating} onPress={() => void locate()} hitSlop={6} style={[styles.editBtn, { backgroundColor: theme.primarySoft }]}>
              {locating ? <ActivityIndicator size="small" color={theme.primary} /> : <Icon name={here ? 'check' : 'pin'} size={13} color={theme.primary} />}
              <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                {locating ? ss.locating : here ? ss.usingCurrent : ss.useCurrent}
              </ThemedText>
            </Pressable>
            {q.address && (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/address-form', params: { id: q.address!.id } })}
                hitSlop={6}
                style={[styles.editBtn, { backgroundColor: theme.primary }]}>
                <Icon name="edit" size={13} color="#ffffff" />
                <ThemedText type="caption" style={[styles.whiteText, styles.bold]}>
                  {ss.editAddress}
                </ThemedText>
              </Pressable>
            )}
          </View>
          {q.address ? (
            <View style={styles.gapXs}>
              <ThemedText type="smallBold">
                {q.address.recipientName} · {q.address.phone}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {[q.address.line, q.address.village, q.address.district].filter(Boolean).join(', ')}
              </ThemedText>
            </View>
          ) : (
            <Button label={ss.addAddress} icon="add" onPress={() => router.push('/address-form')} />
          )}
          {(addresses.data?.length ?? 0) > 1 && (
            <Pressable accessibilityRole="button" onPress={() => setAddressSheet(true)} hitSlop={6} style={styles.row}>
              <Icon name="swap" size={16} color={theme.primary} />
              <ThemedText type="smallBold" themeColor="primary">
                {ss.changeAddress}
              </ThemedText>
            </Pressable>
          )}
          {addressError && <ErrorText>{addressError}</ErrorText>}
        </Card>
        </View>

        <View {...spot('time')}>
        <Card style={[styles.card, bad(slotError)]}>
          <Title icon="clock">{ss.when}</Title>
          <Select label={ss.chooseDay} value={sel ? dayLabel(ss, sel.day) : '—'} onPress={() => setPicker('day')} />
          <Select label={ss.chooseTime} value={daySlots.find((x) => x.id === sel?.slotId)?.label ?? '—'} onPress={() => setPicker('time')} />
          {slotError && <ErrorText>{slotError}</ErrorText>}
        </Card>
        </View>

        <Card style={[styles.card, dim]}>
          <Row label={ss.subtotal} value={money(q.subtotal)} />
          <Row label={ss.delivery} value={q.deliveryFee === null ? '—' : q.deliveryFee === 0 ? ss.free : money(q.deliveryFee)} />
          {q.freeDeliveryShort ? (
            <ThemedText type="caption" themeColor="primary">
              {fill(ss.freeShort, { amount: money(q.freeDeliveryShort) })}
            </ThemedText>
          ) : null}
          <Row label={ss.total} value={money(q.total)} bold />
          {q.rewardPoints > 0 && (
            <View style={[styles.points, { backgroundColor: theme.primarySoft }]}>
              <View style={styles.between}>
                <ThemedText type="smallBold" themeColor="primary">
                  {ss.pointsTotal}
                </ThemedText>
                <ThemedText type="smallBold" themeColor="primary">
                  {fill(ss.pointsBadge, { n: q.rewardPoints.toLocaleString('en-US') })}
                </ThemedText>
              </View>
              <ThemedText type="caption" themeColor="textSecondary">
                {ss.pointsHow}
              </ThemedText>
            </View>
          )}
        </Card>

        {q.transfer && (
          <View {...spot('pay')}>
          <Card style={[styles.card, bad(slipError)]}>
            <TransferPanel title={ss.payTitle} body={ss.payBody} qrPath={q.transfer.hasQr ? '/me/checkout/payment-qr' : null} amount={q.total} transfer={q.transfer} />
            <Title icon="receipt">{ss.slipTitle}</Title>
            <SlipPicker tone="yellow" picked={current} max={MAX_PAYMENT_SLIPS} busy={picking} onAdd={() => void addSlip()} onRemove={(i) => setSlips((list) => list.filter((s) => s.uri !== current[i]?.uri))} />
            {slipError && <ErrorText>{slipError}</ErrorText>}
          </Card>
          </View>
        )}

        {/* The rules, last before paying, in their own colour so nobody misses them. */}
        <View style={styles.rules}>
          <View style={styles.row}>
            <Icon name="alert" size={15} color="#b45309" />
            <ThemedText type="smallBold" style={styles.rulesText}>
              {ss.rulesTitle}
            </ThemedText>
          </View>
          {[fill(ss.ruleFresh, { cutoff: q.cutoff }), fill(ss.ruleHome, { fee: money(q.redeliveryFee) }), ss.ruleWeight, ss.ruleOnline].map((r, i) => (
            <View key={i} style={styles.ruleRow}>
              <ThemedText type="caption">{['🥬', '🏠', '⚖️', '💳'][i]}</ThemedText>
              <ThemedText type="caption" style={[styles.flex, styles.rulesText]}>
                {r}
              </ThemedText>
            </View>
          ))}
        </View>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: accepted }}
          onPress={() => setAccepted(!accepted)}
          {...spot('terms')}
          style={[styles.agree, accepted ? { backgroundColor: theme.primary } : termsError ? bad(true) : { backgroundColor: theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }]}>
          <View style={[styles.box, { borderColor: accepted ? '#ffffff' : termsError ? theme.sale : theme.primary }]}>{accepted && <Icon name="check" size={14} color="#ffffff" strokeWidth={3} />}</View>
          <ThemedText type="smallBold" style={[styles.flex, { color: accepted ? '#ffffff' : termsError ? theme.sale : theme.text }]}>
            {ss.acceptAll}
          </ThemedText>
        </Pressable>
        {sel && (
          <Card style={styles.card}>
            <Check checked={weekly} label={fill(ss.saveWeekly, { weekday: ss.weekdays[new Date(`${sel.day}T00:00:00Z`).getUTCDay()]! })} onPress={() => setWeekly(!weekly)} />
          </Card>
        )}
      </ScrollView>

      <View style={[styles.bar, { backgroundColor: theme.card, borderTopColor: theme.border, paddingBottom: insets.bottom + Spacing.two }]}>
        {tried && blocked && <ErrorText>{ss.fixAbove}</ErrorText>}
        {!tried && !accepted && (
          <Pressable accessibilityRole="button" onPress={() => scroll.current?.scrollToEnd({ animated: true })}>
            <ThemedText type="caption" style={[styles.amber, styles.bold]}>
              ⚠ {ss.termsNeeded} ↓
            </ThemedText>
          </Pressable>
        )}
        {error && (
          <ThemedText type="caption" themeColor="sale">
            {error}
          </ThemedText>
        )}
        <View style={styles.row}>
          <View style={styles.flex}>
            <ThemedText type="caption" themeColor="textSecondary">
              {ss.total}
            </ThemedText>
            <View style={styles.row}>
              <ThemedText type="subtitle" themeColor="primary" style={dim}>
                {money(q.total)}
              </ThemedText>
              {requoting && <ActivityIndicator size="small" color={theme.primary} />}
            </View>
          </View>
          <Button label={ss.pay} loading={placing} disabled={requoting || !q.enabled} onPress={pay} />
        </View>
      </View>

      <Sheet visible={picker !== null} title={picker === 'day' ? ss.chooseDay : ss.chooseTime} onClose={() => setPicker(null)}>
        {picker === 'day'
          ? q.days.map((d) => (
              <Option key={d.day} active={sel?.day === d.day} label={dayLabel(ss, d.day)} onPress={() => (setDay(d.day), setPicker(null))} />
            ))
          : daySlots.map((t) => (
              <Option
                key={t.id}
                active={sel?.slotId === t.id}
                disabled={t.full}
                label={`${t.label}${t.full ? ` · ${ss.slotFull}` : t.left !== null && t.left <= 5 ? ` · ${fill(ss.slotLeft, { n: t.left })}` : ''}`}
                onPress={() => (setSlotId(t.id), setPicker(null))}
              />
            ))}
      </Sheet>

      <Sheet visible={addressSheet} title={ss.where} onClose={() => setAddressSheet(false)}>
        {addresses.data?.map((a) => (
          <Pressable
            key={a.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: a.id === q.address?.id }}
            onPress={() => {
              setAddressId(a.id);
              setAddressSheet(false);
            }}
            style={[styles.option, { borderColor: a.id === q.address?.id ? theme.primary : theme.border }]}>
            <ThemedText type="smallBold">{a.recipientName}</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              {[a.line, a.village, a.district].filter(Boolean).join(', ')}
            </ThemedText>
          </Pressable>
        ))}
        <Button
          label={ss.where}
          icon="add"
          variant="outline"
          onPress={() => {
            setAddressSheet(false);
            router.push('/address-form');
          }}
        />
      </Sheet>
    </KeyboardAvoid>
  );
}

type Spot = 'basket' | 'address' | 'time' | 'pay' | 'terms';

function ErrorText({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.errorRow}>
      <Icon name="alert" size={16} color={theme.sale} />
      <ThemedText type="caption" themeColor="sale" style={[styles.flex, styles.bold]}>
        {children}
      </ThemedText>
    </View>
  );
}

function Title({ icon, children }: { icon: IconName; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      <Icon name={icon} size={18} color={theme.primary} />
      <ThemedText type="smallBold">{children}</ThemedText>
    </View>
  );
}

function Toggle({ active, label, onPress, disabled }: { active: boolean; label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.toggle, { borderColor: active ? theme.primary : theme.border, backgroundColor: active ? theme.primarySoft : theme.card }, disabled && styles.dim]}>
      <ThemedText type="caption" themeColor={active ? 'primary' : 'text'}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

/** A field that opens a list to choose from (day, time). */
function Select({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.select, { backgroundColor: theme.backgroundElement }]}>
      <View style={styles.flex}>
        <ThemedText type="caption" themeColor="textSecondary">
          {label}
        </ThemedText>
        <ThemedText type="smallBold">{value}</ThemedText>
      </View>
      <Icon name="chevron-down" size={18} color={theme.textSecondary} />
    </Pressable>
  );
}

function Option({ active, label, onPress, disabled }: { active: boolean; label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.optionRow, { backgroundColor: active ? theme.primarySoft : theme.backgroundElement }, disabled && styles.dim]}>
      <ThemedText type="small" themeColor={active ? 'primary' : 'text'} style={styles.flex}>
        {label}
      </ThemedText>
      {active && <Icon name="check" size={18} color={theme.primary} />}
    </Pressable>
  );
}

function Check({ checked, label, onPress }: { checked: boolean; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={onPress} style={styles.ruleRow}>
      <View style={[styles.box, { borderColor: theme.primary }, checked && { backgroundColor: theme.primary }]}>{checked && <Icon name="check" size={14} color="#ffffff" strokeWidth={3} />}</View>
      <ThemedText type="smallBold" style={styles.flex}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={styles.between}>
      <ThemedText type={bold ? 'smallBold' : 'small'} themeColor={bold ? 'text' : 'textSecondary'}>
        {label}
      </ThemedText>
      <ThemedText type={bold ? 'smallBold' : 'small'} themeColor={bold ? 'primary' : 'text'}>
        {value}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  pad: { padding: Spacing.four, gap: Spacing.three },
  done: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  content: { padding: Spacing.three, gap: Spacing.three, paddingBottom: Spacing.six },
  card: { padding: Spacing.three, gap: Spacing.two },
  flush: { overflow: 'hidden' },
  line: { padding: Spacing.three, gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexWrap: 'wrap' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  gapXs: { gap: 2 },
  thumb: { width: 60, height: 60, borderRadius: Radius.sm, overflow: 'hidden' },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.sm, paddingHorizontal: Spacing.two, paddingVertical: 6, fontSize: 14 },
  placeholder: { fontSize: 12 },
  top: { alignItems: 'flex-start' },
  trash: { padding: 2 },
  chips: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  toggle: { borderWidth: 1, borderRadius: 999, paddingHorizontal: Spacing.three, paddingVertical: 6 },
  ruleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  option: { borderWidth: 1, borderRadius: Radius.md, padding: Spacing.three, gap: 2 },
  bar: { gap: Spacing.one, paddingHorizontal: Spacing.three, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth },
  amber: { color: '#b45309' },
  bold: { fontWeight: '700' },
  select: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, borderRadius: Radius.md, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  optionRow: { flexDirection: 'row', alignItems: 'center', borderRadius: Radius.md, padding: Spacing.three },
  rules: { backgroundColor: '#fffbeb', borderRadius: Radius.lg, borderWidth: 1, borderColor: '#fde68a', padding: Spacing.three - 2, gap: 6 },
  rulesText: { color: '#451a03' },
  agree: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, borderRadius: Radius.md, padding: Spacing.three, marginTop: Spacing.one },
  dim: { opacity: 0.5 },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: Spacing.two + 2, paddingVertical: 5 },
  whiteText: { color: '#ffffff' },
  points: { gap: 4, borderRadius: Radius.sm, padding: Spacing.two },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  lineError: { paddingHorizontal: Spacing.three, paddingBottom: Spacing.three },
});
