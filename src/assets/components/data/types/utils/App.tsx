import { useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { AuthPage } from './components/AuthPage';
import { CurriculumMapView } from './components/CurriculumMapView';
import { DashboardView } from './components/DashboardView';
import { EditProfileView } from './components/EditProfileView';
import { EvaluationView } from './components/EvaluationView';
import { GlossaryView } from './components/GlossaryView';
import { LandingPage } from './components/LandingPage';
import { LessonView } from './components/LessonView';
import { OnboardingFlow } from './components/OnboardingFlow';
import { ProfileView } from './components/ProfileView';
import { NAHWU_CHAPTERS } from './data/nahwuChapters';
import {
  AppRoute,
  FinalEvaluationResult,
  LessonChapter,
  UserAccount,
  UserProgress
} from './types/nahwu';
import { signOutFirebaseGoogle, subscribeAuthChanges } from './utils/firebaseAuth';
import {
  clearStoredSession,
  getTodayIsoDate,
  isAllChaptersCompleted,
  isChapterUnlocked,
  loadStoredAccount,
  loadStoredProfileForAccount,
  loadStoredProgress,
  recordFinalEvaluation,
  resetAllStoredData,
  saveStoredAccount,
  saveStoredProgress
} from './utils/storage';

function isLegacyTeacherProfile(acc?: UserAccount | null): boolean {
  if (!acc) return false;
  return (acc as UserAccount & { role?: string }).role === 'teacher';
}

export default function App() {
  const [account, setAccount] = useState<UserAccount | null>(() => loadStoredAccount());
  const [progress, setProgress] = useState<UserProgress>(() =>
    loadStoredProgress(loadStoredAccount())
  );

  const [route, setRoute] = useState<AppRoute>(() => {
    const stored = loadStoredAccount();
    if (!stored) return 'landing';
    if (!stored.onboardingCompleted || isLegacyTeacherProfile(stored)) return 'onboarding';
    return 'dashboard';
  });

  const [authInitialTab, setAuthInitialTab] = useState<'login' | 'register'>('login');
  const [activeChapterId, setActiveChapterId] = useState<string>(() => {
    const stored = loadStoredProgress(loadStoredAccount());
    return stored.lastChapterId || NAHWU_CHAPTERS[0].id;
  });

  useEffect(() => {
    const unsubscribe = subscribeAuthChanges(() => {
      // Keeps Firebase auth state listener active for Google session hygiene
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [route, activeChapterId]);

  const handleGoToAuth = (mode: 'login' | 'register') => {
    setAuthInitialTab(mode);
    setRoute('auth');
  };

  const handleAuthenticate = (newAccount: UserAccount) => {
    const savedProfile = loadStoredProfileForAccount(newAccount);
    const isReturningGoogleUser =
      newAccount.authProvider === 'google' &&
      Boolean(savedProfile?.onboardingCompleted) &&
      !isLegacyTeacherProfile(savedProfile);

    const nextAccount: UserAccount = isReturningGoogleUser
      ? {
          ...savedProfile!,
          uid: newAccount.uid ?? savedProfile!.uid,
          email: newAccount.email || savedProfile!.email,
          photoURL: newAccount.photoURL ?? savedProfile!.photoURL,
          authProvider: 'google',
          isDemo: false,
          onboardingCompleted: true
        }
      : {
          ...(isLegacyTeacherProfile(savedProfile) ? {} : savedProfile),
          ...newAccount,
          name: newAccount.isDemo
            ? newAccount.name
            : (!isLegacyTeacherProfile(savedProfile) && savedProfile?.name) || newAccount.name,
          onboardingCompleted: false
        };

    saveStoredAccount(nextAccount);
    setAccount(nextAccount);

    const nextProgress = loadStoredProgress(nextAccount);
    saveStoredProgress(nextProgress, nextAccount);
    setProgress(nextProgress);
    setActiveChapterId(nextProgress.lastChapterId || NAHWU_CHAPTERS[0].id);
    setRoute(isReturningGoogleUser ? 'dashboard' : 'onboarding');
  };

  const handleCompleteOnboarding = (completedAccount: UserAccount) => {
    saveStoredAccount(completedAccount);
    setAccount(completedAccount);
    setRoute('dashboard');
  };

  const handleStartDemoFromLanding = () => {
    handleAuthenticate({
      name: 'Zaid (Mode Tamu)',
      email: 'tamu@nahwubite.id',
      authProvider: 'demo',
      initialLevel: 'pemula',
      isDemo: true,
      joinedAt: new Date().toISOString()
    });
  };

  const handleLogout = async () => {
    if (account?.authProvider === 'google') {
      try {
        await signOutFirebaseGoogle();
      } catch {
        // Ignore sign-out errors
      }
    }
    clearStoredSession();
    setAccount(null);
    setRoute('landing');
  };

  const handleOpenChapter = (chapterId: string) => {
    const target = NAHWU_CHAPTERS.find((c) => c.id === chapterId);
    if (!target) return;
    if (!isChapterUnlocked(target.order, progress.completedChapterIds)) {
      return;
    }

    setActiveChapterId(chapterId);
    const updated: UserProgress = {
      ...progress,
      lastChapterId: chapterId
    };
    setProgress(updated);
    saveStoredProgress(updated, account);
    setRoute('lesson');
  };

  const handleChapterPassed = (chapter: LessonChapter, score: number, total: number) => {
    const alreadyDone = progress.completedChapterIds.includes(chapter.id);
    const today = getTodayIsoDate();
    const updatedCompleted = alreadyDone
      ? progress.completedChapterIds
      : [...progress.completedChapterIds, chapter.id];

    const updatedWeekly = progress.weeklyActivity.map((item, idx) =>
      idx === progress.weeklyActivity.length - 1
        ? {
            ...item,
            minutes: item.minutes + (alreadyDone ? 3 : chapter.durationMinutes),
            lessons: item.lessons + (alreadyDone ? 0 : 1)
          }
        : item
    );

    const nextChapterIndex = NAHWU_CHAPTERS.findIndex((c) => c.id === chapter.id) + 1;
    const nextChapterId =
      nextChapterIndex < NAHWU_CHAPTERS.length
        ? NAHWU_CHAPTERS[nextChapterIndex].id
        : chapter.id;

    const existingBest = progress.chapterScores[chapter.id]?.score ?? 0;
    const updated: UserProgress = {
      ...progress,
      completedChapterIds: updatedCompleted,
      chapterScores: {
        ...progress.chapterScores,
        [chapter.id]: {
          score: Math.max(existingBest, score),
          total,
          passedAt: today
        }
      },
      lastChapterId: nextChapterId,
      xp: progress.xp + (alreadyDone ? 10 : chapter.xpReward),
      streakDays: Math.max(
        1,
        progress.lastActiveDate !== today ? progress.streakDays + 1 : progress.streakDays
      ),
      lastActiveDate: today,
      weeklyActivity: updatedWeekly
    };

    setProgress(updated);
    saveStoredProgress(updated, account);
  };

  const handleHarakatToggle = (hidden: boolean) => {
    const updated: UserProgress = {
      ...progress,
      hideHarakatPreferred: hidden
    };
    setProgress(updated);
    saveStoredProgress(updated, account);
  };

  const handleCompleteEvaluation = (result: FinalEvaluationResult) => {
    const updated = recordFinalEvaluation(progress, result, account);
    setProgress(updated);
  };

  const handleUpdateAccount = (updatedAccount: UserAccount) => {
    setAccount(updatedAccount);
    saveStoredAccount(updatedAccount);
  };

  const handleResetProgress = () => {
    const fresh = resetAllStoredData(account);
    setProgress(fresh);
    setActiveChapterId(fresh.lastChapterId);
  };

  if (route === 'landing' || !account) {
    if (route === 'auth') {
      return (
        <AuthPage
          initialTab={authInitialTab}
          onBackToLanding={() => setRoute('landing')}
          onAuthenticate={handleAuthenticate}
        />
      );
    }
    return (
      <LandingPage
        onGoToAuth={handleGoToAuth}
        onStartDemo={handleStartDemoFromLanding}
      />
    );
  }

  if (route === 'onboarding' || !account.onboardingCompleted || isLegacyTeacherProfile(account)) {
    return (
      <OnboardingFlow
        key={account.email}
        account={account}
        onComplete={handleCompleteOnboarding}
        onLogout={handleLogout}
      />
    );
  }

  const activeChapter =
    NAHWU_CHAPTERS.find((c) => c.id === activeChapterId) ?? NAHWU_CHAPTERS[0];
  const evaluationUnlocked = isAllChaptersCompleted(progress.completedChapterIds);

  return (
    <AppShell
      activeRoute={route}
      account={account}
      isEvaluationUnlocked={evaluationUnlocked}
      onNavigate={(nextRoute) => setRoute(nextRoute)}
      onLogout={handleLogout}
    >
      {route === 'dashboard' && (
        <DashboardView
          account={account}
          progress={progress}
          onOpenChapter={handleOpenChapter}
          onNavigate={(nextRoute) => setRoute(nextRoute)}
        />
      )}

      {route === 'curriculum' && (
        <CurriculumMapView
          progress={progress}
          onSelectChapter={handleOpenChapter}
        />
      )}

      {route === 'lesson' && (
        <LessonView
          chapter={activeChapter}
          progress={progress}
          onBackToMap={() => setRoute('curriculum')}
          onChapterPassed={handleChapterPassed}
          onOpenChapter={handleOpenChapter}
          onOpenEvaluation={() => setRoute('evaluation')}
          onHarakatToggle={handleHarakatToggle}
        />
      )}

      {route === 'glossary' && <GlossaryView />}

      {route === 'evaluation' && (
        <EvaluationView
          progress={progress}
          onOpenChapter={handleOpenChapter}
          onCompleteEvaluation={handleCompleteEvaluation}
          onBackToDashboard={() => setRoute('dashboard')}
        />
      )}

      {route === 'profile' && (
        <ProfileView
          account={account}
          progress={progress}
          onOpenEditProfile={() => setRoute('edit-profile')}
          onToggleDefaultHarakat={handleHarakatToggle}
          onResetProgress={handleResetProgress}
          onLogout={handleLogout}
        />
      )}

      {route === 'edit-profile' && (
        <EditProfileView
          account={account}
          onSave={handleUpdateAccount}
          onBackToProfile={() => setRoute('profile')}
        />
      )}
    </AppShell>
  );
}
