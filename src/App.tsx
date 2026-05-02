/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { 
  GoogleAuthProvider, 
  signInWithPopup, 
  onAuthStateChanged, 
  signOut,
  User
} from 'firebase/auth';
import { 
  doc, 
  setDoc, 
  getDoc, 
  collection, 
  addDoc, 
  updateDoc, 
  deleteDoc,
  onSnapshot, 
  query, 
  where, 
  orderBy,
  serverTimestamp,
  getDocFromServer
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { UserProfile, UserRole, Application, ApplicationStatus } from './types';
import { cn } from './lib/utils';
import { 
  LogOut, 
  Plus, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  ShieldCheck, 
  User as UserIcon,
  ChevronRight,
  Loader2,
  FileText,
  AlertCircle,
  Sparkles
} from 'lucide-react';
import { summarizeApplication } from './services/geminiService';
import { motion, AnimatePresence } from 'framer-motion';
import { Toaster, toast } from 'react-hot-toast';

/// --- Components ---

const Button = ({ 
  children, 
  onClick, 
  variant = 'primary', 
  className, 
  disabled,
  loading,
  type = 'button',
  title
}: { 
  children: React.ReactNode; 
  onClick?: () => void | Promise<void>; 
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'success';
  className?: string;
  disabled?: boolean;
  loading?: boolean;
  type?: 'button' | 'submit' | 'reset';
  title?: string;
}) => {
  const variants = {
    primary: 'bg-[#2b6cb0] text-white hover:bg-[#2c5282]',
    secondary: 'bg-zinc-100 text-zinc-900 hover:bg-zinc-200',
    outline: 'border border-[#e2e8f0] text-[#718096] hover:bg-zinc-50',
    danger: 'bg-[#e53e3e] text-white hover:bg-red-700',
    success: 'bg-[#48bb78] text-white hover:bg-green-600',
  };

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      title={title}
      className={cn(
        'px-6 py-3 rounded font-bold transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed text-sm uppercase tracking-tight',
        variants[variant],
        className
      )}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  );
};

const Card = ({ children, className, key }: { children: React.ReactNode; className?: string; key?: React.Key }) => (
  <div key={key} className={cn('bg-white border border-[#e2e8f0] rounded-lg shadow-sm p-6', className)}>
    {children}
  </div>
);

const Badge = ({ status }: { status: ApplicationStatus }) => {
  const styles = {
    pending_mentor: 'bg-[#ebf8ff] text-[#2c5282]',
    pending_parent: 'bg-purple-50 text-purple-700',
    pending_hod: 'bg-amber-50 text-amber-700',
    approved: 'bg-[#f0fff4] text-[#2f855a]',
    rejected: 'bg-[#fff5f5] text-[#c53030]',
  };

  const labels = {
    pending_mentor: 'Pending Mentor',
    pending_parent: 'Pending Parent',
    pending_hod: 'Pending HOD',
    approved: 'Approved',
    rejected: 'Rejected',
  };

  return (
    <span className={cn('px-2 py-1 rounded text-[11px] font-bold uppercase tracking-wider', styles[status])}>
      {labels[status]}
    </span>
  );
};

// --- Main App ---

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [applications, setApplications] = useState<Application[]>([]);
  const [isAuthReady, setIsAuthReady] = useState(false);

  // Test connection
  useEffect(() => {
    async function testConnection() {
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (error) {
        if (error instanceof Error && error.message.includes('the client is offline')) {
          console.error("Please check your Firebase configuration.");
        }
      }
    }
    testConnection();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        const docRef = doc(db, 'users', firebaseUser.uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          setProfile(docSnap.data() as UserProfile);
        }
      } else {
        setProfile(null);
      }
      setLoading(false);
      setIsAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isAuthReady || !user || !profile) return;

    let q;
    if (profile.role === 'student') {
      q = query(collection(db, 'applications'), where('studentId', '==', user.uid));
    } else if (profile.role === 'gatekeeper' || profile.role === 'admin') {
      q = query(collection(db, 'applications'));
    } else {
      // Approvers see what's pending for them
      const statusMap = {
        mentor: 'pending_mentor',
        parent: 'pending_parent',
        hod: 'pending_hod'
      };
      q = query(
        collection(db, 'applications'), 
        where('status', '==', statusMap[profile.role as keyof typeof statusMap])
      );
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const apps = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Application));
      apps.sort((a, b) => {
        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return timeB - timeA;
      });
      setApplications(apps);
    }, (error) => {
      console.error("Firestore Error:", error);
    });

    return unsubscribe;
  }, [isAuthReady, user, profile]);

  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);

  useEffect(() => {
    if (!isAuthReady || !user || profile?.role !== 'admin') return;
    
    const q = query(collection(db, 'users'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const users = snapshot.docs.map(doc => doc.data() as UserProfile);
      setAllUsers(users);
    }, (error) => {
      console.error("Firestore Users Error:", error);
    });
    return unsubscribe;
  }, [isAuthReady, user, profile]);

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({
      prompt: 'select_account',
      client_id: '117716717865-jf08smkha41iqfh3bi4tmoflncr503eh.apps.googleusercontent.com'
    });
    
    // Add common scopes
    provider.addScope('profile');
    provider.addScope('email');
    
    try {
      // First check if popup is likely to be blocked
      const testWindow = window.open('', 'test', 'width=1,height=1');
      if (testWindow) {
        testWindow.close();
      }
      
      const result = await signInWithPopup(auth, provider);
      console.log('Login successful:', result.user.email);
      toast.success(`Welcome ${result.user.displayName || 'User'}!`);
    } catch (error: any) {
      console.error('Login error:', error);
      
      // Handle specific error codes
      let errorMessage = 'Login failed';
      
      if (error.code === 'auth/popup-blocked') {
        errorMessage = 'Popup blocked! Please allow popups for this site.';
      } else if (error.code === 'auth/cancelled-popup-request') {
        errorMessage = 'Login was cancelled.';
      } else if (error.code === 'auth/operation-not-allowed') {
        errorMessage = 'Google login is not enabled. Please contact admin.';
      } else if (error.code === 'auth/unauthorized-domain') {
        errorMessage = 'This domain is not authorized. Please add localhost to Firebase.';
      } else if (error.code === 'auth/network-request-failed') {
        errorMessage = 'Network error. Please check your connection.';
      } else if (error?.message) {
        errorMessage = error.message;
      }
      
      toast.error(errorMessage);
    }
  };

  const handleLogout = () => signOut(auth);

  const selectRole = async (role: UserRole) => {
    if (!user) return;
    const newProfile: UserProfile = {
      uid: user.uid,
      email: user.email!,
      name: user.displayName || 'Anonymous',
      role
    };
    await setDoc(doc(db, 'users', user.uid), newProfile);
    setProfile(newProfile);
    toast.success(`Role set to ${role}`);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#2b6cb0]" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card className="max-w-md w-full p-10 text-center space-y-8">
          <div className="w-16 h-16 bg-[#2b6cb0] rounded flex items-center justify-center mx-auto">
            <ShieldCheck className="w-8 h-8 text-white" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold tracking-tight uppercase">BFGI Leave Approval System</h1>
            <p className="text-[#718096] text-sm">Sign in to manage your applications and approvals.</p>
          </div>
          <Button onClick={handleLogin} className="w-full">
            Sign in with Google
          </Button>
        </Card>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card className="max-w-2xl w-full p-10 space-y-10">
          <div className="text-center space-y-2">
            <h2 className="text-2xl font-extrabold tracking-tight uppercase">Select Your Role</h2>
            <p className="text-[#718096]">Please choose how you will be using the system.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {(['student', 'mentor', 'parent', 'hod', 'gatekeeper', 'admin'] as UserRole[]).map((role) => (
              <button
                key={role}
                onClick={() => selectRole(role)}
                className="p-8 border border-[#e2e8f0] rounded-lg hover:border-[#2b6cb0] hover:bg-zinc-50 transition-all text-left space-y-3 group"
              >
                <div className="w-12 h-12 bg-zinc-100 rounded flex items-center justify-center group-hover:bg-[#2b6cb0] group-hover:text-white transition-colors">
                  <UserIcon className="w-6 h-6" />
                </div>
                <h3 className="font-extrabold capitalize text-lg">{role}</h3>
                <p className="text-xs text-[#718096] leading-relaxed">
                  {role === 'student' && 'Apply for applications and track status.'}
                  {role === 'mentor' && 'Review and approve student requests.'}
                  {role === 'parent' && 'Give parental consent for applications.'}
                  {role === 'hod' && 'Final departmental approval.'}
                  {role === 'gatekeeper' && 'Verify all approvals at the exit.'}
                  {role === 'admin' && 'Full system access and management.'}
                </p>
              </button>
            ))}
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Toaster position="bottom-right" />
      
      {/* Header */}
      <header className="h-20 bg-white border-b-2 border-[#e2e8f0] sticky top-0 z-10">
        <div className="max-w-[1280px] mx-auto px-10 h-full flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-[#2b6cb0] rounded"></div>
            <div className="text-2xl font-extrabold text-[#2b6cb0] tracking-tighter">
              BFGI LEAVE APPROVAL <span className="font-light text-[#718096] ml-2">/ {profile.role.toUpperCase()}</span>
            </div>
          </div>
          
          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-sm font-bold">{profile.name}</p>
              <p className="text-xs text-[#718096] capitalize">{profile.role}</p>
            </div>
            <div className="w-10 h-10 bg-[#cbd5e0] rounded flex items-center justify-center font-bold text-white">
              {profile.name[0]}
            </div>
            <div className="flex gap-2">
              <div className="flex items-center bg-zinc-100 rounded p-1 mr-2">
                {(['student', 'mentor', 'parent', 'hod', 'gatekeeper', 'admin'] as UserRole[]).map((r) => (
                  <button
                    key={r}
                    onClick={() => selectRole(r)}
                    className={cn(
                      "px-2 py-1 rounded text-[10px] font-bold uppercase transition-all",
                      profile.role === r ? "bg-[#2b6cb0] text-white" : "text-[#718096] hover:bg-zinc-200"
                    )}
                    title={`Switch to ${r} role`}
                  >
                    {r[0]}
                  </button>
                ))}
              </div>
              <Button variant="outline" onClick={handleLogin} className="p-2 min-w-0" title="Switch Account / Login Another">
                <UserIcon className="w-4 h-4" />
              </Button>
              <Button variant="outline" onClick={handleLogout} className="p-2 min-w-0" title="Logout">
                <LogOut className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-[1280px] mx-auto w-full px-10 py-10 flex-1">
        {/* Demo Info Banner */}
        <div className="mb-8 bg-blue-50 border border-blue-200 p-4 rounded-lg flex items-center justify-between">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-[#2b6cb0]" />
            <div className="text-sm">
              <span className="font-bold text-[#2b6cb0]">DEMO MODE ACTIVE:</span> Use the role switcher in the header to jump between perspectives. To test <span className="font-bold italic">simultaneous</span> logins, open this URL in a new Incognito window.
            </div>
          </div>
          <div className="geometric-badge bg-[#2b6cb0] text-white">Full Access Enabled</div>
        </div>

        <AnimatePresence mode="wait">
          {profile.role === 'student' && <StudentView user={user} profile={profile} applications={applications} />}
          {['mentor', 'parent', 'hod'].includes(profile.role) && <ApproverView profile={profile} applications={applications} />}
          {profile.role === 'gatekeeper' && <GatekeeperView applications={applications} />}
          {profile.role === 'admin' && <AdminView applications={applications} users={allUsers} profile={profile} />}
        </AnimatePresence>
      </main>

      <footer className="py-6 text-center border-t border-[#e2e8f0] bg-white mt-auto">
        <p className="text-sm font-bold text-[#718096] uppercase tracking-wider">
          Created by <span className="text-[#2b6cb0]">bantu bazzigar</span>
        </p>
      </footer>
    </div>
  );
}

// --- View Components ---

function StudentView({ user, profile, applications }: { user: User, profile: UserProfile, applications: Application[] }) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    
    setSubmitting(true);
    try {
      await addDoc(collection(db, 'applications'), {
        studentId: user.uid,
        studentName: profile.name,
        studentEmail: profile.email,
        reason: reason.trim(),
        status: 'pending_mentor',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      setReason('');
      toast.success('Application submitted successfully');
    } catch (error) {
      toast.error('Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="grid grid-cols-[320px_1fr] gap-10"
    >
      <div className="space-y-6">
        <Card className="student-profile space-y-6">
          <div className="profile-header flex items-center gap-4 border-b border-[#edf2f7] pb-6">
            <div className="w-16 h-16 bg-[#cbd5e0] rounded flex items-center justify-center font-bold text-white text-2xl">
              {profile.name[0]}
            </div>
            <div>
              <div className="geometric-badge mb-1">Student Profile</div>
              <div className="font-extrabold text-lg">{profile.name}</div>
            </div>
          </div>
          
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-[#718096] uppercase">New Application</label>
              <form onSubmit={handleSubmit} className="space-y-4">
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason for application..."
                  className="w-full min-h-[120px] p-4 rounded border border-[#e2e8f0] focus:ring-2 focus:ring-[#2b6cb0] focus:border-transparent transition-all outline-none text-sm"
                  required
                />
                <Button type="submit" className="w-full" loading={submitting}>
                  <Plus className="w-4 h-4" />
                  Submit Request
                </Button>
              </form>
            </div>
          </div>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <h2 className="text-xl font-extrabold mb-8 uppercase tracking-tight">Application History</h2>
          
          {applications.length === 0 ? (
            <div className="text-center py-20 bg-zinc-50 border border-dashed border-[#cbd5e0] rounded">
              <FileText className="w-10 h-10 text-[#cbd5e0] mx-auto mb-4" />
              <p className="text-[#718096] text-sm font-bold">NO APPLICATIONS FOUND</p>
            </div>
          ) : (
            <div className="space-y-8">
              {applications.map((app) => (
                <div key={app.id} className="border-b border-[#edf2f7] pb-8 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <div className="geometric-badge mb-1">Application #{app.id.slice(0, 8).toUpperCase()}</div>
                      <p className="text-sm font-bold text-[#4a5568]">{app.reason}</p>
                    </div>
                    <Badge status={app.status} />
                  </div>
                  
                  <div className="approval-timeline space-y-0 relative">
                    <TimelineStep 
                      title="Student Application" 
                      subtitle={`Submitted on ${app.createdAt?.toDate().toLocaleDateString()}`}
                      status="done"
                      isLast={false}
                    />
                    <TimelineStep 
                      title="Mentor Verification" 
                      subtitle={app.mentorName ? `Reviewed by ${app.mentorName}` : "Awaiting mentor review"}
                      status={app.mentorApproved === true ? "done" : app.status === 'pending_mentor' ? "current" : app.mentorApproved === false ? "rejected" : "pending"}
                      isLast={false}
                    />
                    <TimelineStep 
                      title="Parental Consent" 
                      subtitle={app.parentName ? `Authorized by ${app.parentName}` : "Awaiting parental consent"}
                      status={app.parentApproved === true ? "done" : app.status === 'pending_parent' ? "current" : app.parentApproved === false ? "rejected" : "pending"}
                      isLast={false}
                    />
                    <TimelineStep 
                      title="HOD Approval" 
                      subtitle={app.hodName ? `Final review by ${app.hodName}` : "Awaiting HOD decision"}
                      status={app.hodApproved === true ? "done" : app.status === 'pending_hod' ? "current" : app.hodApproved === false ? "rejected" : "pending"}
                      isLast={true}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </motion.div>
  );
}

function ApproverView({ profile, applications }: { profile: UserProfile, applications: Application[] }) {
  const [selectedApp, setSelectedApp] = useState<Application | null>(null);
  const [aiInsight, setAiInsight] = useState<string | null>(null);
  const [isAiLoading, setIsAiLoading] = useState(false);

  useEffect(() => {
    if (selectedApp) {
      setAiInsight(null);
      handleGetAiInsight(selectedApp.reason);
    }
  }, [selectedApp?.id]);

  const handleGetAiInsight = async (reason: string) => {
    setIsAiLoading(true);
    const insight = await summarizeApplication(reason);
    setAiInsight(insight);
    setIsAiLoading(false);
  };

  useEffect(() => {
    if (applications.length > 0 && !selectedApp) {
      setSelectedApp(applications[0]);
    } else if (applications.length === 0) {
      setSelectedApp(null);
    }
  }, [applications]);

  const handleAction = async (app: Application, approved: boolean) => {
    const nextStatusMap: Record<string, ApplicationStatus> = {
      mentor: approved ? 'pending_parent' : 'rejected',
      parent: approved ? 'pending_hod' : 'rejected',
      hod: approved ? 'approved' : 'rejected'
    };

    const updateData: any = {
      status: nextStatusMap[profile.role],
      updatedAt: serverTimestamp()
    };

    if (profile.role === 'mentor') {
      updateData.mentorId = profile.uid;
      updateData.mentorName = profile.name;
      updateData.mentorApproved = approved;
    } else if (profile.role === 'parent') {
      updateData.parentId = profile.uid;
      updateData.parentName = profile.name;
      updateData.parentApproved = approved;
    } else if (profile.role === 'hod') {
      updateData.hodId = profile.uid;
      updateData.hodName = profile.name;
      updateData.hodApproved = approved;
    }

    try {
      await updateDoc(doc(db, 'applications', app.id), updateData);
      toast.success(approved ? 'Application approved' : 'Application rejected');
      if (selectedApp?.id === app.id) setSelectedApp(null);
    } catch (error) {
      toast.error('Action failed');
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-10"
    >
      <div className="grid grid-cols-[320px_1fr] gap-10">
        <div className="space-y-6">
          <Card className="space-y-6">
            <h2 className="text-lg font-extrabold uppercase tracking-tight border-b border-[#edf2f7] pb-4">Pending List</h2>
            {applications.length === 0 ? (
              <p className="text-sm text-[#718096] font-bold text-center py-10 uppercase">No pending requests</p>
            ) : (
              <div className="space-y-2">
                {applications.map((app) => (
                  <button
                    key={app.id}
                    onClick={() => setSelectedApp(app)}
                    className={cn(
                      "w-full text-left p-4 rounded border transition-all",
                      selectedApp?.id === app.id 
                        ? "border-[#2b6cb0] bg-blue-50" 
                        : "border-[#e2e8f0] hover:border-[#cbd5e0]"
                    )}
                  >
                    <p className="font-bold text-sm">{app.studentName}</p>
                    <p className="text-xs text-[#718096] line-clamp-1">{app.reason}</p>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {selectedApp ? (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-6">
                <Card className="space-y-6">
                  <div className="profile-header flex items-center gap-4 border-b border-[#edf2f7] pb-6">
                    <div className="w-16 h-16 bg-[#cbd5e0] rounded flex items-center justify-center font-bold text-white text-2xl">
                      {selectedApp.studentName[0]}
                    </div>
                    <div>
                      <div className="geometric-badge mb-1">Application #{selectedApp.id.slice(0, 8).toUpperCase()}</div>
                      <div className="font-extrabold text-lg">{selectedApp.studentName}</div>
                    </div>
                  </div>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="text-[11px] font-extrabold text-[#718096] uppercase">Request Detail</label>
                      <p className="text-sm text-[#4a5568] leading-relaxed mt-2">{selectedApp.reason}</p>
                    </div>

                    {/* AI Insight Section */}
                    <div className="bg-zinc-50 border border-[#e2e8f0] rounded p-4 space-y-2">
                      <div className="flex items-center gap-2 text-[#2b6cb0]">
                        <Sparkles className="w-3 h-3" />
                        <span className="text-[10px] font-extrabold uppercase tracking-wider">AI Insight</span>
                      </div>
                      {isAiLoading ? (
                        <div className="h-4 w-full bg-zinc-200 animate-pulse rounded" />
                      ) : (
                        <p className="text-xs text-[#4a5568] italic leading-relaxed">
                          "{aiInsight || 'No insight available.'}"
                        </p>
                      )}
                    </div>
                  </div>
                </Card>

                <Card>
                  <h2 className="text-lg font-extrabold mb-8 uppercase tracking-tight">Approval Workflow</h2>
                  <div className="approval-timeline space-y-0 relative">
                    <TimelineStep 
                      title="Student Application" 
                      subtitle={`Submitted on ${selectedApp.createdAt?.toDate().toLocaleDateString()}`}
                      status="done"
                      isLast={false}
                    />
                    <TimelineStep 
                      title="Mentor Verification" 
                      subtitle={selectedApp.mentorName ? `Approved by ${selectedApp.mentorName}` : "Awaiting mentor review"}
                      status={selectedApp.mentorApproved === true ? "done" : selectedApp.status === 'pending_mentor' ? "current" : selectedApp.mentorApproved === false ? "rejected" : "pending"}
                      isLast={false}
                    />
                    <TimelineStep 
                      title="Parental Consent" 
                      subtitle={selectedApp.parentName ? `Approved by ${selectedApp.parentName}` : "Awaiting parental consent"}
                      status={selectedApp.parentApproved === true ? "done" : selectedApp.status === 'pending_parent' ? "current" : selectedApp.parentApproved === false ? "rejected" : "pending"}
                      isLast={false}
                    />
                    <TimelineStep 
                      title="HOD Approval" 
                      subtitle={selectedApp.hodName ? `Final review by ${selectedApp.hodName}` : "Awaiting HOD decision"}
                      status={selectedApp.hodApproved === true ? "done" : selectedApp.status === 'pending_hod' ? "current" : selectedApp.hodApproved === false ? "rejected" : "pending"}
                      isLast={true}
                    />
                  </div>
                </Card>
              </div>

              <div className="bg-[#2d3748] text-white p-6 rounded-lg flex items-center justify-between">
                <div>
                  <div className="text-sm opacity-80 uppercase font-bold tracking-wider">Pending {profile.role} Action</div>
                  <div className="text-xl font-extrabold mt-1">Authorize Request for {selectedApp.studentName}?</div>
                </div>
                <div className="flex gap-4">
                  <Button variant="danger" onClick={() => handleAction(selectedApp, false)}>REJECT ALL</Button>
                  <Button variant="success" onClick={() => handleAction(selectedApp, true)}>AUTHORIZE STEP</Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-40 bg-white border border-[#e2e8f0] rounded-lg">
              <CheckCircle2 className="w-16 h-16 text-[#48bb78] mx-auto mb-6" />
              <h3 className="text-2xl font-extrabold uppercase tracking-tight">Workflow Clear</h3>
              <p className="text-[#718096] mt-2">No pending applications require your attention.</p>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function GatekeeperView({ applications }: { applications: Application[] }) {
  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-8"
    >
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight uppercase">Gatekeeper Dashboard</h2>
          <p className="text-[#718096]">Verification of all collective approvals.</p>
        </div>
      </div>

      <Card className="p-0 overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#f8fafc] border-b border-[#e2e8f0]">
              <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Student</th>
              <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Reason</th>
              <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Approval Chain</th>
              <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Final Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#edf2f7]">
            {applications.map((app) => (
              <tr key={app.id} className="hover:bg-[#f8fafc] transition-colors">
                <td className="px-8 py-6">
                  <p className="font-extrabold text-sm">{app.studentName}</p>
                  <p className="text-xs text-[#718096]">{app.studentEmail}</p>
                </td>
                <td className="px-8 py-6">
                  <p className="text-sm text-[#4a5568] line-clamp-1 max-w-xs">{app.reason}</p>
                </td>
                <td className="px-8 py-6">
                  <div className="flex items-center gap-4">
                    <GatekeeperStep label="M" approved={app.mentorApproved} />
                    <GatekeeperStep label="P" approved={app.parentApproved} />
                    <GatekeeperStep label="H" approved={app.hodApproved} />
                  </div>
                </td>
                <td className="px-8 py-6">
                  <Badge status={app.status} />
                </td>
              </tr>
            ))}
            {applications.length === 0 && (
              <tr>
                <td colSpan={4} className="px-8 py-20 text-center text-[#718096] font-bold uppercase italic">
                  No applications to display.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </motion.div>
  );
}

function TimelineStep({ title, subtitle, status, isLast }: { title: string, subtitle: string, status: 'done' | 'current' | 'pending' | 'rejected', isLast: boolean }) {
  return (
    <div className="grid grid-cols-[40px_1fr] gap-5 relative pb-8 last:pb-0">
      {!isLast && (
        <div className={cn(
          "absolute left-[19px] top-10 bottom-0 w-[2px] z-0",
          status === 'done' ? "bg-[#2b6cb0]" : "bg-[#e2e8f0]"
        )} />
      )}
      <div className={cn(
        "w-10 h-10 rounded-full border-2 flex items-center justify-center font-bold z-10 bg-white",
        status === 'done' ? "bg-[#48bb78] border-[#48bb78] text-white" :
        status === 'current' ? "border-[#2b6cb0] border-4 text-[#2b6cb0]" :
        status === 'rejected' ? "bg-[#e53e3e] border-[#e53e3e] text-white" :
        "bg-[#edf2f7] border-[#cbd5e0] text-[#a0aec0]"
      )}>
        {status === 'done' ? '✓' : status === 'rejected' ? '✕' : ''}
      </div>
      <div className="pt-2">
        <p className="font-bold text-sm uppercase tracking-tight">{title}</p>
        <p className="text-xs text-[#718096] mt-1">{subtitle}</p>
        <div className={cn(
          "text-[10px] font-extrabold mt-2 uppercase",
          status === 'done' ? "text-[#38a169]" :
          status === 'current' ? "text-[#3182ce]" :
          status === 'rejected' ? "text-[#e53e3e]" :
          "text-[#a0aec0]"
        )}>
          {status === 'done' ? 'VERIFIED' : status === 'current' ? 'AWAITING DECISION' : status === 'rejected' ? 'REJECTED' : 'QUEUED'}
        </div>
      </div>
    </div>
  );
}

function GatekeeperStep({ label, approved }: { label: string, approved?: boolean }) {
  return (
    <div className={cn(
      "w-8 h-8 rounded flex items-center justify-center text-xs font-bold border",
      approved === true ? "bg-[#f0fff4] border-[#c6f6d5] text-[#2f855a]" :
      approved === false ? "bg-[#fff5f5] border-[#fed7d7] text-[#c53030]" :
      "bg-zinc-50 border-[#e2e8f0] text-[#a0aec0]"
    )}>
      {label}
    </div>
  );
}

function AdminView({ applications, users, profile }: { applications: Application[], users: UserProfile[], profile: UserProfile }) {
  const [activeTab, setActiveTab] = useState<'applications' | 'users'>('applications');
  const [selectedApp, setSelectedApp] = useState<Application | null>(null);
  const [aiInsight, setAiInsight] = useState<string | null>(null);
  const [isAiLoading, setIsAiLoading] = useState(false);

  useEffect(() => {
    if (selectedApp) {
      setAiInsight(null);
      handleGetAiInsight(selectedApp.reason);
    }
  }, [selectedApp?.id]);

  const handleGetAiInsight = async (reason: string) => {
    setIsAiLoading(true);
    const insight = await summarizeApplication(reason);
    setAiInsight(insight);
    setIsAiLoading(false);
  };

  const handleDeleteApplication = async (id: string) => {
    if (!confirm('Are you sure you want to delete this application?')) return;
    try {
      await deleteDoc(doc(db, 'applications', id));
      toast.success('Application deleted');
      if (selectedApp?.id === id) setSelectedApp(null);
    } catch (error) {
      toast.error('Delete failed');
    }
  };

  const handleAdminAction = async (app: Application, approved: boolean, stage: 'mentor' | 'parent' | 'hod') => {
    const nextStatusMap: Record<string, ApplicationStatus> = {
      mentor: approved ? 'pending_parent' : 'rejected',
      parent: approved ? 'pending_hod' : 'rejected',
      hod: approved ? 'approved' : 'rejected'
    };

    const updateData: any = {
      status: nextStatusMap[stage],
      updatedAt: serverTimestamp()
    };

    const adminInfo = { id: 'admin', name: `Admin (${profile.name})`, approved };
    if (stage === 'mentor') {
      updateData.mentorId = profile.uid;
      updateData.mentorName = adminInfo.name;
      updateData.mentorApproved = approved;
    } else if (stage === 'parent') {
      updateData.parentId = profile.uid;
      updateData.parentName = adminInfo.name;
      updateData.parentApproved = approved;
    } else if (stage === 'hod') {
      updateData.hodId = profile.uid;
      updateData.hodName = adminInfo.name;
      updateData.hodApproved = approved;
    }

    try {
      await updateDoc(doc(db, 'applications', app.id), updateData);
      toast.success(`Admin ${approved ? 'approved' : 'rejected'} ${stage} stage`);
      setSelectedApp(prev => prev ? { ...prev, ...updateData } : null);
    } catch (error) {
      toast.error('Action failed');
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-8"
    >
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight uppercase">Administrator Control Panel</h2>
          <p className="text-[#718096]">Comprehensive system oversight and management.</p>
        </div>
        <div className="flex gap-2 bg-white p-1 rounded-lg border border-[#e2e8f0]">
          <button
            onClick={() => { setActiveTab('applications'); setSelectedApp(null); }}
            className={cn(
              "px-4 py-2 rounded font-bold text-xs uppercase tracking-wider transition-all",
              activeTab === 'applications' ? "bg-[#2b6cb0] text-white" : "text-[#718096] hover:bg-zinc-50"
            )}
          >
            Applications
          </button>
          <button
            onClick={() => { setActiveTab('users'); setSelectedApp(null); }}
            className={cn(
              "px-4 py-2 rounded font-bold text-xs uppercase tracking-wider transition-all",
              activeTab === 'users' ? "bg-[#2b6cb0] text-white" : "text-[#718096] hover:bg-zinc-50"
            )}
          >
            Users
          </button>
        </div>
      </div>

      {activeTab === 'applications' ? (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-10">
          <Card className="p-0 overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#e2e8f0]">
                  <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Student</th>
                  <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Reason</th>
                  <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Status</th>
                  <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf2f7]">
                {applications.map((app) => (
                  <tr 
                    key={app.id} 
                    className={cn(
                      "hover:bg-[#f8fafc] transition-colors cursor-pointer",
                      selectedApp?.id === app.id && "bg-blue-50"
                    )}
                    onClick={() => setSelectedApp(app)}
                  >
                    <td className="px-8 py-6">
                      <p className="font-extrabold text-sm">{app.studentName}</p>
                      <p className="text-xs text-[#718096]">{app.studentEmail}</p>
                    </td>
                    <td className="px-8 py-6">
                      <p className="text-sm text-[#4a5568] line-clamp-1 max-w-xs">{app.reason}</p>
                    </td>
                    <td className="px-8 py-6">
                      <Badge status={app.status} />
                    </td>
                    <td className="px-8 py-6">
                      <div className="flex gap-2" onClick={e => e.stopPropagation()}>
                        <Button 
                          variant="outline" 
                          className="p-2 min-w-0 text-[#e53e3e] hover:bg-red-50" 
                          onClick={() => handleDeleteApplication(app.id)}
                          title="Delete Application"
                        >
                          <XCircle className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="space-y-6">
            {selectedApp ? (
              <Card className="space-y-6 sticky top-24">
                <div className="border-b border-[#edf2f7] pb-4">
                  <div className="geometric-badge mb-1">Details</div>
                  <h3 className="font-extrabold text-lg">{selectedApp.studentName}</h3>
                  <p className="text-xs text-[#718096]">{selectedApp.studentEmail}</p>
                </div>
                
                <div className="space-y-4">
                  <div>
                    <label className="text-[11px] font-extrabold text-[#718096] uppercase">Reason</label>
                    <p className="text-sm text-[#4a5568] mt-1">{selectedApp.reason}</p>
                  </div>

                  {/* AI Insight Section */}
                  <div className="bg-zinc-50 border border-[#e2e8f0] rounded p-4 space-y-2">
                    <div className="flex items-center gap-2 text-[#2b6cb0]">
                      <Sparkles className="w-3 h-3" />
                      <span className="text-[10px] font-extrabold uppercase tracking-wider">AI Insight</span>
                    </div>
                    {isAiLoading ? (
                      <div className="h-4 w-full bg-zinc-200 animate-pulse rounded" />
                    ) : (
                      <p className="text-xs text-[#4a5568] italic leading-relaxed">
                        "{aiInsight || 'No insight available.'}"
                      </p>
                    )}
                  </div>

                  <div className="space-y-4 pt-4 border-t border-[#edf2f7]">
                    <label className="text-[11px] font-extrabold text-[#718096] uppercase">Admin Overrides</label>
                    
                    <div className="space-y-3">
                      <AdminOverrideRow 
                        label="Mentor" 
                        status={selectedApp.mentorApproved} 
                        onAction={(approved) => handleAdminAction(selectedApp, approved, 'mentor')}
                      />
                      <AdminOverrideRow 
                        label="Parent" 
                        status={selectedApp.parentApproved} 
                        onAction={(approved) => handleAdminAction(selectedApp, approved, 'parent')}
                        disabled={selectedApp.mentorApproved !== true}
                      />
                      <AdminOverrideRow 
                        label="HOD" 
                        status={selectedApp.hodApproved} 
                        onAction={(approved) => handleAdminAction(selectedApp, approved, 'hod')}
                        disabled={selectedApp.parentApproved !== true}
                      />
                    </div>
                  </div>
                </div>
              </Card>
            ) : (
              <div className="h-full flex items-center justify-center text-[#718096] text-sm font-bold uppercase border-2 border-dashed border-[#e2e8f0] rounded-lg p-10 text-center">
                Select an application to view details and overrides
              </div>
            )}
          </div>
        </div>
      ) : (
        <Card className="p-0 overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-[#e2e8f0]">
                <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">User</th>
                <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Email</th>
                <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Role</th>
                <th className="px-8 py-6 text-[11px] font-extrabold text-[#718096] uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf2f7]">
              {users.map((u) => (
                <tr key={u.uid} className="hover:bg-[#f8fafc] transition-colors">
                  <td className="px-8 py-6">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 bg-[#cbd5e0] rounded flex items-center justify-center font-bold text-white text-xs">
                        {u.name[0]}
                      </div>
                      <p className="font-extrabold text-sm">{u.name}</p>
                    </div>
                  </td>
                  <td className="px-8 py-6">
                    <p className="text-sm text-[#4a5568]">{u.email}</p>
                  </td>
                  <td className="px-8 py-6">
                    <span className="geometric-badge">{u.role}</span>
                  </td>
                  <td className="px-8 py-6">
                    <Button variant="outline" className="p-2 min-w-0" title="Edit User">
                      <UserIcon className="w-4 h-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </motion.div>
  );
}

function AdminOverrideRow({ label, status, onAction, disabled }: { label: string, status?: boolean, onAction: (approved: boolean) => void, disabled?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between p-3 rounded bg-zinc-50 border border-[#e2e8f0]", disabled && "opacity-50")}>
      <span className="text-xs font-bold uppercase">{label}</span>
      <div className="flex gap-2">
        {status === undefined ? (
          <>
            <button 
              disabled={disabled}
              onClick={() => onAction(false)}
              className="p-1 text-[#e53e3e] hover:bg-red-100 rounded transition-colors disabled:cursor-not-allowed"
              aria-label={`Reject ${label}`}
            >
              <XCircle className="w-4 h-4" />
            </button>
            <button 
              disabled={disabled}
              onClick={() => onAction(true)}
              className="p-1 text-[#48bb78] hover:bg-green-100 rounded transition-colors disabled:cursor-not-allowed"
              aria-label={`Approve ${label}`}
            >
              <CheckCircle2 className="w-4 h-4" />
            </button>
          </>
        ) : (
          <span className={cn(
            "text-[10px] font-bold uppercase",
            status ? "text-[#48bb78]" : "text-[#e53e3e]"
          )}>
            {status ? 'Approved' : 'Rejected'}
          </span>
        )}
      </div>
    </div>
  );
}
