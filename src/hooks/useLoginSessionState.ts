import { useState } from "react";
import type { User } from "../types/domain";
import { readSession } from "../services/appBootstrap";

/** 登录会话与登录表单状态：登录态、输入框、可见性、错误与启动校验标记。 */
export function useLoginSessionState() {
  const [session, setSession] = useState<User | null>(readSession);
  const [login, setLogin] = useState({ identifier: "", password: "" });
  const [loginPasswordVisible, setLoginPasswordVisible] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [authChecking, setAuthChecking] = useState(true);

  return {
    session,
    setSession,
    login,
    setLogin,
    loginPasswordVisible,
    setLoginPasswordVisible,
    loginError,
    setLoginError,
    authChecking,
    setAuthChecking,
  };
}
