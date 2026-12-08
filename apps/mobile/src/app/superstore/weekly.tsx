import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, Card, EmptyState, LoadError, Loading } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { CART_KEY } from '@/hooks/use-cart';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError } from '@/lib/api';
import { money } from '@/lib/format';
import { fill } from '@/lib/i18n';
import { superstoreError, useSuperstoreI18n, type WeeklyBasket } from '@/lib/superstore';

/** The customer's weekly Superstore baskets: order one now, pause or remove it. */
export default function WeeklyBasketsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { ss } = useSuperstoreI18n();
  const key = ['superstore', 'weekly'];
  const list = useQuery({ queryKey: key, queryFn: () => api<WeeklyBasket[]>('/me/superstore/subscriptions') });

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (e) {
      Alert.alert(superstoreError(ss, e instanceof ApiError ? e.code : undefined));
    }
  }

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: ss.weeklyTitle }} />
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : !list.data.length ? (
        <EmptyState icon="bag" title={ss.weeklyTitle} body={ss.weeklyEmpty} />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="small" themeColor="textSecondary">
            {ss.weeklyBody}
          </ThemedText>
          {list.data.map((w) => (
            <Card key={w.id} style={[styles.card, !w.isActive && styles.dim]}>
              <ThemedText type="smallBold">{fill(ss.every, { weekday: ss.weekdays[w.weekday]!, slot: w.slot ?? '' })}</ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                {w.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
              </ThemedText>
              <ThemedText type="smallBold" themeColor="primary">
                {money(w.total)}
              </ThemedText>
              <View style={styles.row}>
                <Button
                  label={ss.weeklyOrder}
                  size="sm"
                  onPress={() =>
                    void run(async () => {
                      const r = await api<{ slotId: string }>(`/me/superstore/subscriptions/${w.id}/fill`, { method: 'POST' });
                      void queryClient.invalidateQueries({ queryKey: CART_KEY });
                      router.push({ pathname: '/superstore/checkout', params: { slot: r.slotId } });
                    })
                  }
                />
                <Button label={w.isActive ? ss.weeklyPause : ss.weeklyResume} size="sm" variant="outline" onPress={() => void run(() => api(`/me/superstore/subscriptions/${w.id}`, { method: 'PATCH', body: { isActive: !w.isActive } }))} />
                <Button label={ss.weeklyRemove} size="sm" variant="outline" onPress={() => void run(() => api(`/me/superstore/subscriptions/${w.id}`, { method: 'DELETE' }))} />
              </View>
            </Card>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: Spacing.three, gap: Spacing.three },
  card: { padding: Spacing.three, gap: Spacing.two },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  dim: { opacity: 0.6 },
});
