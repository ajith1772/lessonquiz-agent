// 1. Firebase Console -> Project Settings -> Your apps (Web) എന്നതിൽ നിന്നുള്ള config ഇവിടെ പേസ്റ്റ് ചെയ്യുക
export const firebaseConfig = {
  apiKey: "AIzaSyBAfpwSPcPWQ5Ugat1ptARdaBMqsOX--GY",
  authDomain: "lessonquiz-agent.firebaseapp.com",
  projectId: "lessonquiz-agent",
  storageBucket: "lessonquiz-agent.firebasestorage.app",
  messagingSenderId: "635992090609",
  appId: "1:635992090609:web:c238d294dc17274388c650",
  measurementId: "G-MWY3YG4XFL"
};

// 2. നിങ്ങളുടെ Cloudflare Worker URL ഇവിടെ പേസ്റ്റ് ചെയ്യുക
export const GENERATE_FUNCTION_URL =
  "https://lessonquiz-proxy.sreeboseaji.workers.dev";

// Add your exact Google / Email address here to unlock Admin Delete across all tabs
export const ADMIN_EMAILS = [
  "sreeboseaji@gmail.com"
];

