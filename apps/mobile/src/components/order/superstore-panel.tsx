import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Notice } from '@/components/order/notice';
import { SlipPicker, useAskPhoto } from '@/components/order/payment';
import { PrivateImage } from '@/components/seller/private-image';
import { ThemedText } from '@/components/themed-text';
import { Button, Card } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, localized, upload } from '@/lib/api';
import { dateTime, money } from '@/lib/format';
import { fill } from '@/lib/i18n';
import type { LocalFile } from '@/lib/orders';
import { dayLabel, superstoreError, useSuperstoreI18n, type SuperstoreOrder } from '@/lib/superstore';

const STEP_OF: Record<string, number> = { paying: -1, paid: 0, buying: 1, packed: 2, notHome: 2, onTheWay: 3, delivered: 4, completed: 4, cancelled: -1 };
type Pick = LocalFile & { key: string | null; uploading: boolean; failed: boolean };

/**
 * The Superstore part of an order: the delivery day and slot, where it is (paid → market →
 * packed → on the way → delivered), weights and refunds, a new slot when nobody was home, and
 * the freshness guarantee.
 */
export function SuperstorePanel({ number }: { number: string }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const askPhoto = useAskPhoto();
  const { ss, locale } = useSuperstoreI18n();
  const key = ['superstore', 'order', number];
  const order = useQuery({ queryKey: key, queryFn: () => api<SuperstoreOrder>(`/me/superstore/orders/${encodeURIComponent(number)}`) });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [viewProof, setViewProof] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [feeSlip, setFeeSlip] = useState<Pick | null>(null);
  const [claimItems, setClaimItems] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [photos, setPhotos] = useState<Pick[]>([]);

  const o = order.data;
  if (!o) return null;
  const d = o.delivery;
  const step = STEP_OF[o.stage] ?? -1;
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const fail = (e: unknown) => setError(superstoreError(ss, e instanceof ApiError ? e.code : undefined));

  /** A photo uploaded right away; resolves to its storage key (null if it failed). */
  async function send(path: string, field: string, file: LocalFile): Promise<string | null> {
    try {
      return (await upload<Record<string, string>>(path, 'file', file))[field] ?? null;
    } catch (e) {
      fail(e);
      return null;
    }
  }

  async function addFeeSlip() {
    const file = await askPhoto();
    if (!file) return;
    setFeeSlip({ ...file, key: null, uploading: true, failed: false });
    const k = await send('/me/checkout/slips', 'slipKey', file);
    setFeeSlip({ ...file, key: k, uploading: false, failed: !k });
  }

  async function addPhoto() {
    const file = await askPhoto();
    if (!file) return;
    setPhotos((l) => [...l, { ...file, key: null, uploading: true, failed: false }]);
    const k = await send('/me/superstore/claim-photos', 'key', file);
    setPhotos((l) => l.map((p) => (p.uri === file.uri ? { ...p, key: k, uploading: false, failed: !k } : p)));
  }

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const newDay = o.days.find((x) => x.day === (day ?? o.days[0]?.day));
  return (
    <>
      <Card style={styles.card}>
        <View style={styles.row}>
          <Icon name="truck" size={18} color={theme.primary} />
          <ThemedText type="smallBold" style={styles.flex}>
            {fill(ss.deliveryOn, { day: dayLabel(ss, d.day), slot: d.slot })}
          </ThemedText>
        </View>
        <View style={styles.steps}>
          {ss.steps.map((label, i) => (
            <View key={label} style={styles.step}>
              <View style={[styles.dot, { backgroundColor: i <= step ? theme.primary : theme.border }]}>{i <= step && <Icon name="check" size={11} color="#ffffff" strokeWidth={3} />}</View>
              <ThemedText type="caption" themeColor={i <= step ? 'primary' : 'textSecondary'} numberOfLines={1}>
                {label}
              </ThemedText>
            </View>
          ))}
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          {ss.stages[o.stage]}
        </ThemedText>
        {o.stage === 'onTheWay' && d.arrivingAt && (
          <Notice tone="green" icon="truck">
            {ss.arriving}
          </Notice>
        )}
        {o.phone && <Button label={ss.callStore} icon="phone" variant="outline" size="sm" onPress={() => void Linking.openURL(`tel:${o.phone}`)} />}
        {d.hasProof && <Button label={ss.proof} icon="image" variant="outline" size="sm" onPress={() => setViewProof(true)} />}
      </Card>

      {d.redelivery && (
        <Card style={styles.card}>
          <Notice tone={d.redelivery.paidAt ? 'green' : 'red'} icon="alert" title={ss.notHomeTitle}>
            {d.redelivery.paidAt ? ss.redeliveryPaid : d.redelivery.slipSent ? ss.redeliverySent : fill(ss.notHomeBody, { fee: money(d.redelivery.fee) })}
          </Notice>
          {d.redelivery.needed && (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {o.days.map((x) => (
                  <Chip key={x.day} active={newDay?.day === x.day} label={dayLabel(ss, x.day)} onPress={() => setDay(x.day)} />
                ))}
              </ScrollView>
              <View style={styles.wrap}>
                {newDay?.slots.map((s) => (
                  <Chip key={s.id} active={slot === s.id} disabled={s.full} label={s.label} onPress={() => setSlot(s.id)} />
                ))}
              </View>
              <SlipPicker picked={feeSlip ? [feeSlip] : []} max={1} onAdd={() => void addFeeSlip()} onRemove={() => setFeeSlip(null)} />
              <Button
                label={ss.sendFee}
                loading={busy}
                disabled={!newDay || !slot || !feeSlip?.key}
                onPress={() => void act(() => api(`/me/superstore/orders/${number}/redeliver`, { method: 'POST', body: { day: newDay!.day, slotId: slot, slipKey: feeSlip!.key } }))}
              />
            </>
          )}
        </Card>
      )}

      <Card style={styles.card}>
        {o.items.map((i) => {
          const unit = localized(i.unit.name, locale);
          const packed = i.substituteName ? fill(ss.replacedWith, { name: i.substituteName }) : i.packedQuantity === 0 ? ss.soldOut : i.packedQuantity !== null && i.packedQuantity !== i.quantity ? fill(ss.packedAs, { n: i.packedQuantity, unit }) : null;
          return (
            <View key={i.id} style={styles.item}>
              <ThemedText type="small">
                {i.keepCold ? '❄ ' : ''}
                {i.name} × {i.quantity} {unit}
              </ThemedText>
              {i.note && (
                <ThemedText type="caption" themeColor="textSecondary">
                  “{i.note}”
                </ThemedText>
              )}
              {packed && <ThemedText type="caption">{packed}</ThemedText>}
              {i.refundAmount > 0 && (
                <ThemedText type="caption" themeColor="primary">
                  {fill(ss.refunded, { amount: money(i.refundAmount) })}
                </ThemedText>
              )}
            </View>
          );
        })}
        {o.refundTotal > 0 && (
          <ThemedText type="smallBold" themeColor="primary">
            {fill(ss.refundTotal, { amount: money(o.refundTotal) })}
          </ThemedText>
        )}
        {o.pointsEarned > 0 ? (
          <ThemedText type="smallBold" themeColor="primary">
            {fill(ss.pointsEarned, { n: o.pointsEarned.toLocaleString('en-US') })}
          </ThemedText>
        ) : (
          o.rewardPoints > 0 &&
          o.status !== 'COMPLETED' &&
          o.status !== 'CANCELLED' && (
            <ThemedText type="caption" themeColor="textSecondary">
              <ThemedText type="caption" themeColor="primary" style={{ fontWeight: '700' }}>
                {fill(ss.pointsBadge, { n: o.rewardPoints.toLocaleString('en-US') })}
              </ThemedText>{' '}
              · {ss.pointsHow}
            </ThemedText>
          )
        )}
      </Card>

      {o.claims.map((c) => (
        <Card key={c.id} style={styles.card}>
          <ThemedText type="smallBold">
            {ss.claimTitle} · {ss.claimStatus[c.status]}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {c.reason}
          </ThemedText>
          {c.points ? (
            <ThemedText type="caption" themeColor="primary">
              {fill(ss.claimPoints, { n: c.points })}
            </ThemedText>
          ) : null}
          {c.decisionNote && <ThemedText type="caption">{c.decisionNote}</ThemedText>}
        </Card>
      ))}

      {o.claimUntil && (
        <Card style={styles.card}>
          <ThemedText type="smallBold">🥬 {ss.claimTitle}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {fill(ss.claimBody, { time: dateTime(o.claimUntil, locale) })}
          </ThemedText>
          <ThemedText type="caption">{ss.claimPick}</ThemedText>
          <View style={styles.wrap}>
            {o.items.map((i) => (
              <Chip key={i.id} active={claimItems.includes(i.id)} label={i.name} onPress={() => setClaimItems((l) => (l.includes(i.id) ? l.filter((x) => x !== i.id) : [...l, i.id]))} />
            ))}
          </View>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder={ss.claimReason}
            placeholderTextColor={theme.textSecondary}
            maxLength={500}
            multiline
            style={[styles.input, { color: theme.text, borderColor: theme.border }]}
          />
          <ThemedText type="caption">{ss.claimPhotos}</ThemedText>
          <SlipPicker picked={photos} max={4} onAdd={() => void addPhoto()} onRemove={(i) => setPhotos((l) => l.filter((_, j) => j !== i))} />
          <Button
            label={ss.claimSend}
            loading={busy}
            disabled={!claimItems.length || !reason.trim() || !photos.some((p) => p.key) || photos.some((p) => p.uploading)}
            onPress={() =>
              void act(() =>
                api(`/me/superstore/orders/${number}/claims`, {
                  method: 'POST',
                  body: { itemIds: claimItems, reason: reason.trim(), photoKeys: photos.flatMap((p) => (p.key ? [p.key] : [])) },
                }),
              )
            }
          />
        </Card>
      )}
      {error && (
        <ThemedText type="caption" themeColor="sale">
          {error}
        </ThemedText>
      )}
      <PrivateImage path={viewProof ? `/me/superstore/orders/${number}/proof` : null} onClose={() => setViewProof(false)} />
    </>
  );
}

function Chip({ active, label, onPress, disabled }: { active: boolean; label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, { borderColor: active ? theme.primary : theme.border, backgroundColor: active ? theme.primarySoft : theme.card }, disabled && styles.dim]}>
      <ThemedText type="caption" themeColor={active ? 'primary' : 'text'} numberOfLines={1}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { padding: Spacing.three, gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  steps: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  step: { flex: 1, alignItems: 'center', gap: 4 },
  dot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  item: { gap: 2, paddingVertical: 4 },
  chips: { gap: Spacing.two },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: Spacing.three, paddingVertical: 6, maxWidth: 220 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.sm, padding: Spacing.two, minHeight: 60, textAlignVertical: 'top', fontSize: 14 },
  dim: { opacity: 0.5 },
});
