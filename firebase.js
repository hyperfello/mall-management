// Shared Firebase setup for the Shopping Mall Management System.
// Keep this file in the same folder as the HTML and JavaScript files.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyANdXqr4yHsJn7hDrQbvcAJ-Bo-sJEsoKA",
  authDomain: "ainsa-mall.firebaseapp.com",
  projectId: "ainsa-mall",
  storageBucket: "ainsa-mall.firebasestorage.app",
  messagingSenderId: "164307107141",
  appId: "1:164307107141:web:eee0409461184242c1922c",
  measurementId: "G-LYHMNB6JH5"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
