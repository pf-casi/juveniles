// Configuración pública de Firebase (segura en el cliente)
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getAuth }       from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import { getFirestore }  from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";

export const firebaseConfig = {
  apiKey:            "AIzaSyBPBz1M8rKDAPUsCnGriojBFPIlSCcGZBM",
  authDomain:        "casi-juveniles.firebaseapp.com",
  projectId:         "casi-juveniles",
  storageBucket:     "casi-juveniles.firebasestorage.app",
  messagingSenderId: "699887931467",
  appId:             "1:699887931467:web:1d0ff29f3e2dc070e6bdce"
};

export const app  = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db   = getFirestore(app);
