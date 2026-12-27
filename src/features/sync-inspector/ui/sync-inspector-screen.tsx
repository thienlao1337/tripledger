import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatCountdown, formatRelativeTime } from '@/shared/lib/relative-time';
import { useTheme } from '@/shared/theme';
import { AppText, Button, Card, Chip, ChipGroup, confirmAction, Section } from '@/shared/ui';

import { useSyncBadge } from '../hooks/use-sync-badge';
import { type OutboxEntry, type ServerEntity, useSyncInspector } from '../hooks/use-sync-inspector';

const LATENCIES = [0, 400, 1500, 3000] as const;
const FAILURE_RATES = [0, 0.25, 0.5, 1] as const;

/**
 * A window into the offline-first engine: go offline and watch the raw outbox drain into the
 * server, row by row. In demo mode it can also inject latency and failures and shows what the
 * simulated server holds.
 */
export function SyncInspectorScreen() {
  const inspector = useSyncInspector();
  const badge = useSyncBadge();
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  // A 1 s tick keeps backoff countdowns and "x min ago" honest while the inspector is open.
  const clock = inspector.now;
  const [now, setNow] = useState(clock);
  useEffect(() => {
    const timer = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(timer);
  }, [clock]);
  const { status, settings, outbox } = inspector;
  const entries = outbox.status === 'ready' ? outbox.data : [];
  const isDemo = inspector.serverUrl === null;
  const failed = entries.filter((e) => e.status === 'FAILED').length;

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxl + insets.bottom }}
    >
      <Section title="Status">
        <Card style={{ gap: spacing.xs }}>
          <AppText variant="heading">{badge.label}</AppText>
          <AppText variant="caption" tone="secondary" selectable>
            Server: {inspector.serverUrl ?? 'simulated in this app'}
          </AppText>
          <AppText variant="caption" tone="secondary">
            Device network: {status.networkConnected ? 'connected' : 'offline'}
            {settings.simulateOffline ? ' · offline simulated' : ''}
          </AppText>
          <AppText variant="caption" tone="secondary">
            Last full sync: {status.lastSyncedAt ? formatRelativeTime(status.lastSyncedAt, now) : 'never'}
          </AppText>
          {status.lastReport ? (
            <AppText variant="caption" tone="secondary">
              Last run: {status.lastReport.outcome.toLowerCase().replace('_', ' ')} · pushed {status.lastReport.pushed}{' '}
              · pulled {status.lastReport.pulled}
              {status.lastReport.rejected ? ` · rejected ${status.lastReport.rejected}` : ''}
              {status.lastReport.nextAttemptAt
                ? ` · retry ${formatCountdown(status.lastReport.nextAttemptAt, now)}`
                : ''}
            </AppText>
          ) : null}
          {status.lastError ? (
            <AppText variant="caption" tone="negative" selectable>
              {status.lastError}
            </AppText>
          ) : null}
        </Card>
      </Section>

      <Section title={isDemo ? 'Demo controls' : 'Controls'}>
        <Card style={{ gap: spacing.lg }}>
          <View style={[styles.row, styles.between]}>
            <View style={styles.grow}>
              <AppText variant="label">Simulate offline</AppText>
              <AppText variant="caption" tone="secondary">
                Writes keep working and queue up below.
              </AppText>
            </View>
            <Switch
              accessibilityLabel="Simulate offline"
              value={settings.simulateOffline}
              onValueChange={inspector.setSimulateOffline}
              trackColor={{ true: colors.accent, false: colors.border }}
            />
          </View>
          {isDemo ? (
            <>
              <ChipGroup label="Server latency" scrollable>
                {LATENCIES.map((ms) => (
                  <Chip
                    key={ms}
                    label={ms === 0 ? 'None' : `${ms} ms`}
                    selected={settings.latencyMs === ms}
                    onPress={() => inspector.setLatencyMs(ms)}
                  />
                ))}
              </ChipGroup>
              <ChipGroup label="Server errors (HTTP 503)" scrollable>
                {FAILURE_RATES.map((rate) => (
                  <Chip
                    key={rate}
                    label={rate === 0 ? 'None' : `${rate * 100}%`}
                    selected={settings.failureRate === rate}
                    onPress={() => inspector.setFailureRate(rate)}
                  />
                ))}
              </ChipGroup>
            </>
          ) : null}
          <View style={[styles.row, { gap: spacing.sm }]}>
            <View style={styles.grow}>
              <Button
                title={status.isSyncing ? 'Syncing…' : 'Sync now'}
                loading={status.isSyncing}
                onPress={() => void inspector.syncNow()}
              />
            </View>
            {failed > 0 ? (
              <View style={styles.grow}>
                <Button
                  title={`Retry ${failed} failed`}
                  variant="secondary"
                  onPress={() => void inspector.retryFailed()}
                />
              </View>
            ) : null}
          </View>
        </Card>
      </Section>

      <Section title={`Outbox · sync_queue (${entries.length})`}>
        {entries.length === 0 ? (
          <Card>
            <AppText variant="caption" tone="secondary">
              Empty: every local change has reached the server.
            </AppText>
          </Card>
        ) : (
          entries.map((entry) => (
            <OutboxRow
              key={entry.id}
              entry={entry}
              now={now}
              onRetry={() => void inspector.retryFailed(entry.id)}
              onDiscard={() => inspector.discard(entry.id)}
            />
          ))
        )}
      </Section>

      {isDemo ? (
        <Section title={`Simulated server (${inspector.serverEntities.length})`}>
          <AppText variant="caption" tone="secondary">
            “Edit elsewhere” writes a newer version from another device. The next pull applies it here by
            last-write-wins; a pending local edit made later still wins.
          </AppText>
          {inspector.serverEntities.slice(0, 50).map((entity) => (
            <ServerRow
              key={`${entity.entityType}:${entity.entityId}`}
              entity={entity}
              now={now}
              onEditElsewhere={() => void inspector.simulateEditElsewhere(entity.entityType, entity.entityId)}
            />
          ))}
        </Section>
      ) : null}
    </ScrollView>
  );
}

type OutboxRowProps = {
  entry: OutboxEntry;
  now: number;
  onRetry: () => void;
  /** Resolves to an explanation when the discard did not happen. */
  onDiscard: () => Promise<string | null>;
};

function OutboxRow({ entry, now, onRetry, onDiscard }: OutboxRowProps) {
  const { colors, spacing } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [discardProblem, setDiscardProblem] = useState<string | null>(null);
  const discard = async () => {
    const confirmed = await confirmAction({
      title: 'Discard this change?',
      message:
        'This device goes back to the server’s version. If the server never received it, it is deleted here, along with anything that only exists because of it.',
      confirmLabel: 'Discard',
      destructive: true,
    });
    if (confirmed) setDiscardProblem(await onDiscard());
  };
  const statusTone = entry.status === 'FAILED' ? 'negative' : entry.status === 'IN_FLIGHT' ? 'accent' : 'warning';
  return (
    <Card style={{ gap: spacing.xs }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${entry.operation} ${entry.entityType}, ${entry.status}. ${expanded ? 'Hide' : 'Show'} payload`}
        onPress={() => setExpanded((v) => !v)}
        style={{ gap: spacing.xxs }}
      >
        <View style={[styles.row, styles.between]}>
          <AppText variant="label" style={styles.mono}>
            #{entry.seq} {entry.operation} {entry.entityType}
          </AppText>
          <AppText variant="caption" tone={statusTone}>
            {entry.status}
          </AppText>
        </View>
        <AppText variant="caption" tone="secondary" style={styles.mono} numberOfLines={1}>
          {entry.entityId}
        </AppText>
        <AppText variant="caption" tone="secondary">
          queued {formatRelativeTime(entry.createdAt, now)} · attempts {entry.retryCount}
          {entry.status === 'PENDING' && entry.nextAttemptAt > now
            ? ` · next ${formatCountdown(entry.nextAttemptAt, now)}`
            : ''}
        </AppText>
        {entry.lastError ? (
          <AppText variant="caption" tone="negative" selectable>
            {entry.lastError}
          </AppText>
        ) : null}
      </Pressable>
      {expanded ? (
        <AppText
          variant="caption"
          selectable
          style={[styles.mono, styles.payload, { backgroundColor: colors.surfaceMuted, padding: spacing.sm }]}
        >
          {JSON.stringify(entry.payload, null, 2)}
        </AppText>
      ) : null}
      {entry.status === 'FAILED' ? (
        <View style={[styles.row, { gap: spacing.sm }]}>
          <Button title="Retry" variant="secondary" size="small" onPress={onRetry} />
          <Button title="Discard" variant="ghost" size="small" onPress={() => void discard()} />
        </View>
      ) : null}
      {discardProblem ? (
        <AppText variant="caption" tone="negative" accessibilityLiveRegion="polite">
          {discardProblem}
        </AppText>
      ) : null}
    </Card>
  );
}

function ServerRow({
  entity,
  now,
  onEditElsewhere,
}: {
  entity: ServerEntity;
  now: number;
  onEditElsewhere: () => void;
}) {
  const { spacing } = useTheme();
  return (
    <Card>
      <View style={[styles.row, { gap: spacing.md }]}>
        <View style={[styles.grow, { gap: spacing.xxs }]}>
          <AppText variant="label" style={styles.mono}>
            #{entity.serverSeq} {entity.entityType}
            {entity.deleted ? ' · deleted' : ''}
          </AppText>
          <AppText variant="caption" tone="secondary" style={styles.mono} numberOfLines={1}>
            {entity.entityId}
          </AppText>
          <AppText variant="caption" tone="secondary" numberOfLines={1}>
            by {entity.originDeviceId} · {formatRelativeTime(entity.updatedAt, now)}
          </AppText>
        </View>
        {entity.deleted ? null : (
          <Button title="Edit elsewhere" variant="ghost" size="small" onPress={onEditElsewhere} />
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { justifyContent: 'space-between' },
  grow: { flex: 1 },
  mono: { fontFamily: 'monospace' },
  payload: { borderRadius: 6 },
});
