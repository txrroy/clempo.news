import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WorkbenchV2 } from '@/components/admin-v2/WorkbenchV2';
import { AdminLoginV3 } from '@/components/admin-v3/AdminLoginV3';
import { FeedbackV3 } from '@/components/admin-v3/FeedbackV3';
import { NewsCollectorDrawerV3 } from '@/components/admin-v3/NewsCollectorDrawerV3';
import {
  V3Button,
  V3Text,
  V3UserAvatar,
} from '@/components/admin-v3/primitives';
import {
  SettingsV3,
  type V3SettingsTab,
} from '@/components/admin-v3/SettingsV3';
import { SystemV3 } from '@/components/admin-v3/SystemV3';
import { V3_COLORS, V3_SPACE } from '@/components/admin-v3/tokens';
import { useAdminAuth } from '@/hooks/useAdminAuth';
import { useAdminArticles } from '@/hooks/useArticles';
import { useFeedback } from '@/hooks/useFeedback';
import {
  useAgentPolicy,
  useLatestPipelineRun,
  useSourcesConfig,
} from '@/hooks/useGovernance';

type V2NavId = 'workbench' | 'feedback' | 'system' | 'settings';

const NAV_ITEMS: { id: V2NavId; label: string }[] = [
  { id: 'workbench', label: 'Workbench' },
  { id: 'feedback', label: 'Feedback' },
  { id: 'system', label: 'System' },
  { id: 'settings', label: 'Settings' },
];

export default function AdminV2DashboardScreen() {
  const {
    user,
    loading: authLoading,
    isAuthorized,
    isAdmin,
    authError,
    signIn,
    signInWithGoogle,
    logOut,
    getIdToken,
  } = useAdminAuth();

  const {
    articles,
    loading: articlesLoading,
    error: articlesError,
    saveChanges,
    approveArticle,
    rejectArticle,
    unpublishArticle,
    confirmSourceChecked,
  } = useAdminArticles(isAuthorized);

  const {
    activePolicy,
    versions,
    savePolicyVersion,
    rollbackToVersion,
  } = useAgentPolicy(isAuthorized);

  const {
    sources,
    toggleSource,
    addSource,
    removeSource,
    resetDefaults,
  } = useSourcesConfig(isAuthorized);

  const latestRunLog = useLatestPipelineRun(isAuthorized);
  const {
    items: feedbackItems,
    loading: feedbackLoading,
    error: feedbackError,
  } = useFeedback(isAuthorized);

  const [activeNav, setActiveNav] = useState<V2NavId>('workbench');
  const [settingsTab, setSettingsTab] = useState<V3SettingsTab>('sources');
  const [collectionTimeUtc, setCollectionTimeUtc] = useState('06:00 UTC');
  const [collectorOpen, setCollectorOpen] = useState(false);

  const today = useMemo(() => new Date().toISOString().split('T')[0], []);

  const availableDates = useMemo(() => {
    const set = new Set<string>();
    for (const a of articles) {
      if (a.date) set.add(a.date);
    }
    if (set.size === 0) set.add(today);
    return Array.from(set).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  }, [articles, today]);

  const [selectedDateOverride, setSelectedDateOverride] = useState<string | null>(
    null
  );
  const selectedDate =
    selectedDateOverride && availableDates.includes(selectedDateOverride)
      ? selectedDateOverride
      : availableDates[0] ?? today;

  const editionArticles = useMemo(
    () => articles.filter((a) => a.date === selectedDate),
    [articles, selectedDate]
  );

  if (authLoading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: V3_COLORS.surface }}>
        <View
          style={{
            flex: 1,
            backgroundColor: V3_COLORS.canvas,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <V3Text role="mono">LOADING SESSION...</V3Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!user || !isAuthorized) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: V3_COLORS.surface }}>
        <AdminLoginV3
          authError={authError}
          unauthorizedEmail={user && !isAuthorized ? user.email ?? null : null}
          onSignIn={signIn}
          onGoogleSignIn={signInWithGoogle}
          onSignOut={logOut}
        />
      </SafeAreaView>
    );
  }

  const userEmail = user.email ?? '';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: V3_COLORS.surface }}>
      <View style={{ flex: 1, backgroundColor: V3_COLORS.canvas }}>
        {/* Top Nav */}
        <View
          style={{
            backgroundColor: V3_COLORS.surface,
            borderBottomWidth: 1,
            borderBottomColor: V3_COLORS.border,
            paddingHorizontal: V3_SPACE.xl,
            paddingVertical: V3_SPACE.md,
          }}
        >
          <View
            style={{
              width: '100%',
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: V3_SPACE.md,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: V3_SPACE.xl,
                flexWrap: 'wrap',
              }}
            >
              <V3Text role="headline" weight="700">
                Clempo · Inbox Workbench
              </V3Text>

              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: V3_SPACE.lg,
                }}
              >
                {NAV_ITEMS.map((item) => {
                  const active = activeNav === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => setActiveNav(item.id)}
                      style={{
                        paddingVertical: V3_SPACE.xs,
                        borderBottomWidth: 2,
                        borderBottomColor: active
                          ? V3_COLORS.accent
                          : 'transparent',
                      }}
                    >
                      <V3Text role="kicker" tone={active ? 'ink' : 'muted'}>
                        {item.label}
                      </V3Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: V3_SPACE.md,
              }}
            >
              <V3UserAvatar
                photoURL={user.photoURL}
                fallbackName={user.displayName || userEmail}
              />
              <V3Button
                label="Sign out"
                variant="outline"
                size="sm"
                onPress={logOut}
              />
            </View>
          </View>
        </View>

        {articlesError ? (
          <View style={{ padding: V3_SPACE.md }}>
            <V3Text role="body" tone="danger">
              {articlesError}
            </V3Text>
          </View>
        ) : null}

        {articlesLoading ? (
          <View
            style={{
              flex: 1,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <V3Text role="mono">LOADING EDITION...</V3Text>
          </View>
        ) : activeNav === 'workbench' ? (
          <WorkbenchV2
            articles={articles}
            selectedDate={selectedDate}
            availableDates={availableDates}
            onSelectDate={setSelectedDateOverride}
            activePolicy={activePolicy}
            adminUid={user.uid}
            getIdToken={getIdToken}
            onStartCollecting={() => setCollectorOpen(true)}
            onSaveChanges={saveChanges}
            onApproveArticle={approveArticle}
            onRejectArticle={rejectArticle}
            onUnpublishArticle={unpublishArticle}
            onConfirmSourceChecked={confirmSourceChecked}
          />
        ) : (
          <ScrollView
            style={{ flex: 1, backgroundColor: V3_COLORS.canvas }}
            contentContainerStyle={{
              maxWidth: 1180,
              width: '100%',
              alignSelf: 'center',
              paddingHorizontal: V3_SPACE.xxl,
              paddingVertical: V3_SPACE.xl,
              paddingBottom: V3_SPACE.xxl * 2,
            }}
          >
            {activeNav === 'feedback' ? (
              <FeedbackV3
                items={feedbackItems}
                loading={feedbackLoading}
                error={feedbackError}
                articles={articles}
                onOpenArticle={() => setActiveNav('workbench')}
              />
            ) : activeNav === 'system' ? (
              <SystemV3
                activePolicy={activePolicy}
                sources={sources}
                articles={articles}
                isAdmin={isAdmin}
                userEmail={userEmail}
                onSaveVersion={savePolicyVersion}
                onOpenSettingsTab={(tab) => {
                  setSettingsTab(tab);
                  setActiveNav('settings');
                }}
              />
            ) : (
              <SettingsV3
                activeTab={settingsTab}
                onChangeTab={setSettingsTab}
                activePolicy={activePolicy}
                versions={versions}
                isAdmin={isAdmin}
                userEmail={userEmail}
                onRollback={rollbackToVersion}
                sources={sources}
                onToggleSource={toggleSource}
                onAddSource={addSource}
                onRemoveSource={removeSource}
                onResetDefaults={resetDefaults}
                collectionTimeUtc={collectionTimeUtc}
                onChangeCollectionTimeUtc={setCollectionTimeUtc}
              />
            )}
          </ScrollView>
        )}

        <NewsCollectorDrawerV3
          visible={collectorOpen}
          getIdToken={getIdToken}
          initialArticles={editionArticles}
          latestRunLog={latestRunLog}
          onClose={() => setCollectorOpen(false)}
          onOpenArticle={() => {
            setCollectorOpen(false);
            setActiveNav('workbench');
          }}
        />
      </View>
    </SafeAreaView>
  );
}
