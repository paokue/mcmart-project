import { KeyboardAvoid } from '@/components/keyboard-avoid';
import { Icon } from '@/components/icon';
import { formatPhone } from '@talad/shared';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Field, Input } from '@/components/form';
import { ThemedText } from '@/components/themed-text';
import { Button, Card } from '@/components/ui';
import { BrandGreen, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, avatarSrc, upload, type CustomerProfile } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { date } from '@/lib/format';
import { fill, useI18n } from '@/lib/i18n';
import { shrinkPhoto } from '@/lib/shrink-photo';

/** Edit profile, as on the website: photo, name and email. The sign-in phone number can't change here. */
export default function ProfileScreen() {
  const theme = useTheme();
  const { t, locale } = useI18n();
  const { customer, updateCustomer, signOut } = useAuth();
  const router = useRouter();
  const [name, setName] = useState(customer?.name ?? '');
  const [email, setEmail] = useState(customer?.email ?? '');
  const [busy, setBusy] = useState<'save' | 'photo' | 'delete' | null>(null);
  if (!customer) return null;
  const photo = avatarSrc(customer);
  const initials = customer.name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const fail = (e: unknown) => Alert.alert(e instanceof ApiError ? e.message : t.common.error);

  async function save() {
    if (!name.trim()) return Alert.alert(t.acct.required);
    setBusy('save');
    try {
      updateCustomer(await api<CustomerProfile>('/me/profile', { method: 'PUT', body: { name: name.trim(), email: email.trim() } }));
      Alert.alert(t.acct.saved);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function changePhoto() {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (picked.canceled || !picked.assets[0]) return;
    setBusy('photo');
    try {
      updateCustomer(await upload<CustomerProfile>('/me/avatar', 'file', await shrinkPhoto(picked.assets[0])));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function removePhoto() {
    setBusy('photo');
    try {
      updateCustomer(await api<CustomerProfile>('/me/avatar', { method: 'DELETE' }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  /** Google Play requires deleting the account from inside the app. Two steps: warning, then confirm. */
  function askDelete() {
    Alert.alert(t.acct.accountDeleteTitle, t.acct.accountDeleteBody, [
      { text: t.acct.cancel, style: 'cancel' },
      { text: t.acct.accountDeleteConfirm, style: 'destructive', onPress: () => void deleteAccount() },
    ]);
  }

  async function deleteAccount() {
    setBusy('delete');
    try {
      await api('/me', { method: 'DELETE' });
      await signOut();
      router.replace('/');
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      Alert.alert(code === 'OWNS_SHOP' ? t.acct.accountDeleteOwnsShop : code === 'OPEN_ORDERS' ? t.acct.accountDeleteOpenOrders : t.acct.accountDeleteFailed);
      setBusy(null);
    }
  }

  return (
    <KeyboardAvoid style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: t.acct.profile }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card style={styles.photoCard}>
          <Pressable accessibilityRole="button" accessibilityLabel={t.acct.changePhoto} onPress={() => void changePhoto()} style={styles.avatar}>
            {photo ? <Image source={photo} style={StyleSheet.absoluteFill} contentFit="cover" /> : <ThemedText style={styles.initials}>{initials}</ThemedText>}
            <View style={[styles.camera, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Icon name="camera" size={16} color={theme.primary} />
            </View>
          </Pressable>
          <View style={styles.photoActions}>
            <ThemedText type="caption" themeColor="textSecondary">
              {fill(t.acct.memberSince, { date: date(customer.createdAt, locale) })}
            </ThemedText>
            {/* Small, side by side: change, and remove when a photo was uploaded. */}
            <View style={styles.photoButtons}>
              <Pressable
                accessibilityRole="button"
                disabled={busy === 'photo'}
                onPress={() => void changePhoto()}
                style={({ pressed }) => [styles.smallButton, { borderColor: theme.primary }, (pressed || busy === 'photo') && styles.pressed]}>
                {busy === 'photo' ? <ActivityIndicator size="small" color={theme.primary} /> : <Icon name="image" size={15} color={theme.primary} />}
                <ThemedText type="caption" themeColor="primary" style={styles.bold}>
                  {t.acct.changePhoto}
                </ThemedText>
              </Pressable>
              {!!customer.avatarVersion && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy === 'photo'}
                  onPress={() => void removePhoto()}
                  style={({ pressed }) => [styles.smallButton, { borderColor: theme.sale }, (pressed || busy === 'photo') && styles.pressed]}>
                  <Icon name="trash" size={15} color={theme.sale} />
                  <ThemedText type="caption" themeColor="sale" style={styles.bold}>
                    {t.acct.removePhoto}
                  </ThemedText>
                </Pressable>
              )}
            </View>
          </View>
        </Card>

        <Card style={styles.card}>
          <Field label={t.acct.name}>
            <Input value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
          </Field>
          <Field label={t.acct.email}>
            <Input value={email} onChangeText={setEmail} placeholder={t.acct.emailPlaceholder} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
          </Field>
          <Field label={t.acct.phone} hint={t.acct.phoneLocked}>
            <Input value={customer.phone ? formatPhone(customer.phone) : ''} editable={false} />
          </Field>
          <Button label={t.acct.save} loading={busy === 'save'} onPress={() => void save()} />
        </Card>

        <Card>
          <ThemedText type="smallBold" style={styles.methodsTitle}>
            {t.acct.signInMethods}
          </ThemedText>
          {[
            { label: t.acct.phone, on: customer.phone !== null, detail: customer.phone && formatPhone(customer.phone) },
            { label: 'Google', on: customer.linked.google, detail: null },
            { label: 'Apple', on: customer.linked.apple, detail: null },
          ].map((m) => (
            <View key={m.label} style={[styles.method, { borderTopColor: theme.border }]}>
              <View style={styles.flex}>
                <ThemedText type="small">{m.label}</ThemedText>
                {m.detail && (
                  <ThemedText type="caption" themeColor="textSecondary">
                    {m.detail}
                  </ThemedText>
                )}
              </View>
              {m.on ? (
                <View style={styles.connected}>
                  <Icon name="done" size={16} color={theme.primary} />
                  <ThemedText type="caption" themeColor="primary">
                    {t.acct.connected}
                  </ThemedText>
                </View>
              ) : (
                <ThemedText type="caption" themeColor="textSecondary">
                  {t.acct.notConnected}
                </ThemedText>
              )}
            </View>
          ))}
        </Card>

        <Card style={styles.card}>
          <View style={styles.flex}>
            <ThemedText type="smallBold">{t.acct.accountDelete}</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              {t.acct.accountDeleteHint}
            </ThemedText>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={busy === 'delete'}
            onPress={askDelete}
            style={({ pressed }) => [styles.smallButton, styles.deleteButton, { borderColor: theme.sale }, (pressed || busy === 'delete') && styles.pressed]}>
            {busy === 'delete' ? <ActivityIndicator size="small" color={theme.sale} /> : <Icon name="trash" size={15} color={theme.sale} />}
            <ThemedText type="caption" themeColor="sale" style={styles.bold}>
              {t.acct.accountDelete}
            </ThemedText>
          </Pressable>
        </Card>
      </ScrollView>
    </KeyboardAvoid>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: Spacing.three, gap: Spacing.three, paddingBottom: Spacing.six },
  photoCard: { padding: Spacing.three, flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  avatar: { width: 84, height: 84, borderRadius: 42, backgroundColor: BrandGreen, alignItems: 'center', justifyContent: 'center' },
  initials: { color: '#ffffff', fontSize: 28, lineHeight: 36, fontWeight: '800' },
  camera: { position: 'absolute', right: -2, bottom: -2, width: 30, height: 30, borderRadius: 15, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  photoActions: { flex: 1, gap: Spacing.two },
  photoButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  smallButton: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1.5, borderRadius: Radius.full, paddingHorizontal: Spacing.two + 2, paddingVertical: 6 },
  bold: { fontWeight: '700' },
  pressed: { opacity: 0.7 },
  card: { padding: Spacing.three, gap: Spacing.three },
  methodsTitle: { padding: Spacing.three, paddingBottom: Spacing.two },
  method: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two + 2, borderTopWidth: StyleSheet.hairlineWidth },
  connected: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  deleteButton: { alignSelf: 'flex-start' },
});
