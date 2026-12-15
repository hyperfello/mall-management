
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";

import {
    getAuth,
    signInWithEmailAndPassword,
    sendPasswordResetEmail,
    setPersistence,
    browserLocalPersistence,
    browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";

import {
    getFirestore,
    doc,
    getDoc
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

// Firebase configuration
const firebaseConfig = {
    apiKey: "AIzaSyANdXqr4yHsJn7hDrQbvcAJ-Bo-sJEsoKA",
    authDomain: "ainsa-mall.firebaseapp.com",
    projectId: "ainsa-mall",
    storageBucket: "ainsa-mall.firebasestorage.app",
    messagingSenderId: "164307107141",
    appId: "1:164307107141:web:eee0409461184242c1922c",
    measurementId: "G-LYHMNB6JH5"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Get HTML elements
const loginForm = document.getElementById("loginForm");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const loginButton = document.getElementById("loginButton");
const message = document.getElementById("message");
const emailError = document.getElementById("emailError");
const passwordError = document.getElementById("passwordError");
const togglePassword = document.getElementById("togglePassword");
const forgotPassword = document.getElementById("forgotPassword");
const rememberMe = document.getElementById("rememberMe");

// Show messages on the login page
function showMessage(text, isError = true) {
    message.textContent = text;
    message.style.color = isError ? "#c62828" : "#16833b";
}

// Show or hide password
togglePassword.addEventListener("click", () => {
    const showing = passwordInput.type === "text";

    passwordInput.type = showing ? "password" : "text";
    togglePassword.textContent = showing ? "Show" : "Hide";
});

// Login form
loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    message.textContent = "";
    emailError.textContent = "";
    passwordError.textContent = "";

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!email || !password) {
        showMessage("Please enter your email and password.");
        return;
    }

    loginButton.disabled = true;
    loginButton.textContent = "Signing in...";

    try {
        // Remember the user or use session-only persistence
        await setPersistence(
            auth,
            rememberMe.checked
                ? browserLocalPersistence
                : browserSessionPersistence
        );

        // Sign in with Firebase Authentication
        const result = await signInWithEmailAndPassword(
            auth,
            email,
            password
        );

        // Find the user's profile in Firestore
        const userRef = doc(db, "users", result.user.uid);
        const userSnapshot = await getDoc(userRef);

        if (!userSnapshot.exists()) {
            showMessage(
                "Your account exists, but its user profile was not found. Contact the mall administrator."
            );
            await auth.signOut();
            return;
        }

        const userData = userSnapshot.data();
        const role = String(userData.role || "").toLowerCase();

        // Redirect according to the saved role
        if (role === "tenant") {
            window.location.href = "tenant.html";
        } else if (role === "admin" || role === "owner") {
            window.location.href = "owner-dashboard.html";
        } else {
            showMessage(
                "Your account role is not recognized. Contact the mall administrator."
            );
            await auth.signOut();
        }

    } catch (error) {
        console.error("Login error:", error);

        const errors = {
            "auth/invalid-credential":
                "Incorrect email or password.",
            "auth/invalid-email":
                "Please enter a valid email address.",
            "auth/user-disabled":
                "This account has been disabled.",
            "auth/too-many-requests":
                "Too many attempts. Please try again later.",
            "auth/network-request-failed":
                "Network error. Check your internet connection.",
            "auth/operation-not-allowed":
                "Email and password login is not enabled in Firebase."
        };

        if (error.code === "permission-denied") {
            showMessage(
                "Access to your user profile was denied. Check your Firestore security rules."
            );
        } else {
            showMessage(
                errors[error.code] ||
                "Login failed. Check the browser console for details."
            );
        }

    } finally {
        loginButton.disabled = false;
        loginButton.textContent = "Login";
    }
});

// Forgot password
forgotPassword.addEventListener("click", async () => {
    const email = emailInput.value.trim();

    if (!email) {
        showMessage("Enter your email address first.");
        emailInput.focus();
        return;
    }

    try {
        await sendPasswordResetEmail(auth, email);
        showMessage(
            "If the account exists, a password reset email has been sent.",
            false
        );
    } catch (error) {
        console.error("Password reset error:", error);
        showMessage(
            "Unable to send the reset email. Check the email address and Firebase settings."
        );
    }
});
