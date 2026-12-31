"use client";

import React, { useState, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
	Bell,
	CheckCheck,
	AlertTriangle,
	Megaphone,
	ShieldAlert,
	Info,
	ExternalLink,
	RefreshCw,
	Sparkles,
	X,
	Check,
} from "lucide-react";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	getVapidPublicKeyAction,
	savePushSubscriptionAction,
	getUserNotificationsAction,
	markNotificationReadAction,
	markAllNotificationsReadAction,
	sendTestPushAction,
} from "@/server/actions/pushActions";
import type { InAppNotification } from "@/lib/push-notifications";

interface NotificationCenterProps {
	userRole?: string;
	className?: string;
	buttonClassName?: string;
	isDark?: boolean;
	align?: "left" | "right" | "auto";
}

function urlBase64ToUint8Array(base64String: string) {
	const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding)
		.replace(/\-/g, "+")
		.replace(/_/g, "/");

	const rawData = window.atob(base64);
	const outputArray = new Uint8Array(rawData.length);

	for (let i = 0; i < rawData.length; ++i) {
		outputArray[i] = rawData.charCodeAt(i);
	}
	return outputArray;
}

export function NotificationCenter({
	userRole,
	className = "",
	buttonClassName = "",
	isDark = false,
	align = "auto",
}: NotificationCenterProps) {
	const router = useRouter();
	const [isOpen, setIsOpen] = useState(false);
	const [notifications, setNotifications] = useState<InAppNotification[]>([]);
	const [unreadCount, setUnreadCount] = useState(0);
	const [pushPermission, setPushPermission] = useState<NotificationPermission | "unsupported">("default");
	const [isSubscribed, setIsSubscribed] = useState(false);
	const [selectedNotification, setSelectedNotification] = useState<InAppNotification | null>(null);
	const [popupToast, setPopupToast] = useState<InAppNotification | null>(null);
	const [isPending, startTransition] = useTransition();
	const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const initialLoadRef = useRef(true);
	const lastPoppedIdRef = useRef<string | null>(null);
	const lastFocusLoadAtRef = useRef<number>(0);

	// 1. Initial Load & Permission Detection
	useEffect(() => {
		if (typeof window !== "undefined" && "Notification" in window) {
			setPushPermission(Notification.permission);
			checkExistingSubscription();
		} else {
			setPushPermission("unsupported");
		}
		lastFocusLoadAtRef.current = Date.now();
		loadNotifications();

		// Refresh alerts periodically (every 5 minutes when visible) and on window focus (60s cooldown)
		const interval = setInterval(() => {
			if (typeof document !== "undefined" && document.visibilityState !== "visible") {
				return;
			}
			lastFocusLoadAtRef.current = Date.now();
			loadNotifications();
		}, 5 * 60 * 1000);
		const onFocus = () => {
			if (Date.now() - lastFocusLoadAtRef.current < 60 * 1000) {
				return;
			}
			lastFocusLoadAtRef.current = Date.now();
			loadNotifications();
		};
		window.addEventListener("focus", onFocus);

		return () => {
			clearInterval(interval);
			window.removeEventListener("focus", onFocus);
		};
	}, []);

	// Click outside to close drawer
	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
				setIsOpen(false);
			}
		};
		if (isOpen) {
			document.addEventListener("mousedown", handleClickOutside);
		}
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isOpen]);

	async function checkExistingSubscription() {
		try {
			if ("serviceWorker" in navigator && "PushManager" in window) {
				const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
				await navigator.serviceWorker.ready;
				let sub = await reg.pushManager.getSubscription();

				// If user already granted permission, ensure they are registered with the backend
				if (!sub && typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
					const publicKey = await getVapidPublicKeyAction();
					if (publicKey) {
						const convertedVapidKey = urlBase64ToUint8Array(publicKey);
						sub = await reg.pushManager.subscribe({
							userVisibleOnly: true,
							applicationServerKey: convertedVapidKey,
						});
					}
				}

				if (sub) {
					const subJson = sub.toJSON();
					if (subJson.endpoint && subJson.keys?.p256dh && subJson.keys?.auth) {
						await savePushSubscriptionAction(
							{
								endpoint: subJson.endpoint,
								keys: {
									p256dh: subJson.keys.p256dh,
									auth: subJson.keys.auth,
								},
							},
							navigator.userAgent,
						);
					}
					setIsSubscribed(true);
				} else {
					setIsSubscribed(false);
				}
			}
		} catch (e) {
			console.warn("[Push] Subscription check error:", e);
			setIsSubscribed(false);
		}
	}

	async function loadNotifications() {
		try {
			const res = await getUserNotificationsAction();
			setNotifications(res.notifications);
			setUnreadCount(res.unreadCount);

			// Detect new unread alert to pop up on screen
			const unreadList = res.notifications.filter(
				(n) => !n.readBy.includes("self") && n.readBy.length === 0,
			);
			const newest = unreadList[0];
			if (newest) {
				const dismissedKey = `dismissed_toast_${newest.id}`;
				const isDismissed =
					typeof window !== "undefined" &&
					sessionStorage.getItem(dismissedKey) === "true";

				if (!isDismissed && newest.id !== lastPoppedIdRef.current) {
					lastPoppedIdRef.current = newest.id;
					setPopupToast(newest);

					// Trigger native browser notification via ServiceWorker or Notification API
					if (
						typeof window !== "undefined" &&
						"Notification" in window &&
						Notification.permission === "granted"
					) {
						if ("serviceWorker" in navigator) {
							navigator.serviceWorker.ready
								.then((reg) => {
									reg.showNotification(newest.title, {
										body: newest.body,
										icon: "/favicons/android-chrome-192x192.png",
										badge: "/favicons/android-chrome-192x192.png",
										tag: newest.id,
										data: { url: newest.url || "/dashboard" },
									});
								})
								.catch(() => {
									try {
										new Notification(newest.title, {
											body: newest.body,
											icon: "/favicons/android-chrome-192x192.png",
											tag: newest.id,
										});
									} catch {}
								});
						} else {
							try {
								new Notification(newest.title, {
									body: newest.body,
									icon: "/favicons/android-chrome-192x192.png",
									tag: newest.id,
								});
							} catch {}
						}
					}
				}
			}
		} catch (err) {
			// Non-fatal if offline or unauthenticated
		}
	}

	// 2. Enable Web Push Subscription
	const handleEnablePush = () => {
		startTransition(async () => {
			try {
				if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
					setStatusFeedback("Push notifications are not supported on this browser.");
					return;
				}

				const permission = await Notification.requestPermission();
				setPushPermission(permission);

				if (permission !== "granted") {
					setStatusFeedback("Push permission denied. You can re-enable it in browser settings.");
					return;
				}

				const publicKey = await getVapidPublicKeyAction();
				if (!publicKey) {
					setStatusFeedback("VAPID server key not initialized.");
					return;
				}

				const reg = await navigator.serviceWorker.ready;
				let sub = await reg.pushManager.getSubscription();

				if (!sub) {
					const convertedVapidKey = urlBase64ToUint8Array(publicKey);
					sub = await reg.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: convertedVapidKey,
					});
				}

				const subJson = sub.toJSON();
				if (subJson.endpoint && subJson.keys?.p256dh && subJson.keys?.auth) {
					await savePushSubscriptionAction(
						{
							endpoint: subJson.endpoint,
							keys: {
								p256dh: subJson.keys.p256dh,
								auth: subJson.keys.auth,
							},
						},
						navigator.userAgent,
					);
					setIsSubscribed(true);
					setStatusFeedback("Push notifications successfully activated on this device!");
					setTimeout(() => setStatusFeedback(null), 4000);
				}
			} catch (err: any) {
				console.error("[Push] Subscription error:", err);
				setStatusFeedback(`Subscription failed: ${err.message || "Unknown error"}`);
			}
		});
	};

	// 3. Send Self Test Push
	const handleSendTestPush = () => {
		startTransition(async () => {
			try {
				const res = await sendTestPushAction({
					title: "PharmaQL Test Push",
					body: "Real-time Web Push notification working smoothly on your device!",
					url: "/dashboard",
				});
				setStatusFeedback(res.message);
				setTimeout(() => setStatusFeedback(null), 4000);
				await loadNotifications();
			} catch (err: any) {
				setStatusFeedback(`Test failed: ${err.message}`);
			}
		});
	};

	// 4. Mark Single as Read & Open Detail Modal
	const handleNotificationClick = (item: InAppNotification, e?: React.MouseEvent) => {
		if (e) {
			e.preventDefault();
			e.stopPropagation();
		}
		setIsOpen(false);
		setSelectedNotification(item);
		startTransition(async () => {
			await markNotificationReadAction(item.id);
			setNotifications((prev) =>
				prev.map((n) => (n.id === item.id ? { ...n, readBy: [...n.readBy, "self"] } : n)),
			);
			setUnreadCount((c) => Math.max(0, c - 1));
		});
	};

	// 5. Mark All as Read
	const handleMarkAllRead = () => {
		startTransition(async () => {
			await markAllNotificationsReadAction();
			setNotifications((prev) =>
				prev.map((n) => ({ ...n, readBy: [...n.readBy, "self"] })),
			);
			setUnreadCount(0);
			setStatusFeedback("All notifications marked as read.");
			setTimeout(() => setStatusFeedback(null), 3000);
		});
	};

	const formatRelativeTime = (isoString: string) => {
		try {
			const diff = Date.now() - new Date(isoString).getTime();
			const mins = Math.floor(diff / 60000);
			if (mins < 1) return "Just now";
			if (mins < 60) return `${mins}m ago`;
			const hours = Math.floor(mins / 60);
			if (hours < 24) return `${hours}h ago`;
			const days = Math.floor(hours / 24);
			return `${days}d ago`;
		} catch {
			return "";
		}
	};

	const getCategoryIcon = (category: string) => {
		switch (category) {
			case "OVERDUE":
				return (
					<span
						className={`flex h-6 w-6 items-center justify-center rounded-lg shrink-0 ${
							isDark
								? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
								: "bg-rose-100 text-rose-700 border border-rose-200"
						}`}
					>
						<AlertTriangle className="h-3.5 w-3.5" />
					</span>
				);
			case "NOTICE":
				return (
					<span
						className={`flex h-6 w-6 items-center justify-center rounded-lg shrink-0 ${
							isDark
								? "bg-blue-500/20 text-blue-300 border border-blue-500/40"
								: "bg-blue-100 text-blue-700 border border-blue-200"
						}`}
					>
						<Megaphone className="h-3.5 w-3.5" />
					</span>
				);
			case "SUBSCRIPTION":
				return (
					<span
						className={`flex h-6 w-6 items-center justify-center rounded-lg shrink-0 ${
							isDark
								? "bg-purple-500/20 text-purple-300 border border-purple-500/40"
								: "bg-purple-100 text-purple-700 border border-purple-200"
						}`}
					>
						<ShieldAlert className="h-3.5 w-3.5" />
					</span>
				);
			default:
				return (
					<span
						className={`flex h-6 w-6 items-center justify-center rounded-lg shrink-0 ${
							isDark
								? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
								: "bg-sky-100 text-sky-700 border border-sky-200"
						}`}
					>
						<Info className="h-3.5 w-3.5" />
					</span>
				);
		}
	};

	return (
		<div className={`relative ${className}`} ref={popoverRef}>
			{/* Bell Button with Unread Badge */}
			<button
				aria-label="View notifications and alerts"
				className={
					buttonClassName ||
					`relative flex h-8.5 w-8.5 items-center justify-center rounded-lg border transition ${
						isDark
							? "border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700 hover:text-white"
							: "border-gray-200 bg-white text-gray-700 hover:bg-gray-50 hover:text-[#0B2545]"
					}`
				}
				onClick={() => {
					setIsOpen(!isOpen);
					if (!isOpen) loadNotifications();
				}}
				title="Notifications & Field Alerts"
				type="button"
			>
				<Bell className="h-4 w-4" />
				{unreadCount > 0 && (
					<span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[9px] font-black text-white shadow-xs animate-pulse ring-2 ring-white dark:ring-gray-900">
						{unreadCount > 9 ? "9+" : unreadCount}
					</span>
				)}
			</button>

			{/* Dropdown Popover Drawer */}
			{isOpen && (
				<div
					className={`absolute ${
						align === "left"
							? "left-0"
							: align === "auto"
								? "right-0 md:left-0 md:right-auto"
								: "right-0"
					} mt-2 z-[100] w-[calc(100vw-2rem)] sm:w-96 max-w-sm sm:max-w-md max-h-[85vh] flex flex-col rounded-2xl border shadow-2xl backdrop-blur-xl transition-all ${
						isDark
							? "border-gray-700 bg-gray-900 text-white shadow-black/60"
							: "border-gray-200 bg-white text-gray-900 shadow-slate-900/10"
					}`}
				>
					{/* Popover Header */}
					<div
						className={`flex items-center justify-between border-b px-4 py-3.5 ${
							isDark ? "border-gray-800 bg-gray-950/60" : "border-gray-200 bg-gray-50/90"
						}`}
					>
						<div className="flex items-center gap-2">
							<h3
								className={`font-black text-sm tracking-tight ${
									isDark ? "text-white" : "text-[#0B2545]"
								}`}
							>
								Alerts &amp; Notices
							</h3>
							{unreadCount > 0 && (
								<span
									className={`rounded-full px-2 py-0.5 font-bold text-[10px] ${
										isDark
											? "border border-blue-500/40 bg-blue-500/20 text-blue-300"
											: "border border-rose-500/20 bg-rose-50 text-rose-600"
									}`}
								>
									{unreadCount} new
								</span>
							)}
						</div>
						<div className="flex items-center gap-1.5">
							{unreadCount > 0 && (
								<button
									className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
										isDark
											? "border border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700 hover:text-white"
											: "border border-gray-200 bg-white text-gray-700 hover:bg-gray-100 hover:text-[#0B2545]"
									}`}
									disabled={isPending}
									onClick={handleMarkAllRead}
									title="Mark all as read"
									type="button"
								>
									<CheckCheck className="h-3.5 w-3.5 text-blue-400" />
									<span>Read All</span>
								</button>
							)}
							<button
								aria-label="Close notification panel"
								className={`rounded-lg p-1.5 transition ${
									isDark
										? "text-gray-400 hover:bg-gray-800 hover:text-white"
										: "text-gray-400 hover:bg-gray-100 hover:text-gray-700"
								}`}
								onClick={() => setIsOpen(false)}
								type="button"
							>
								<X className="h-4 w-4" />
							</button>
						</div>
					</div>

					{/* Feedback Banner */}
					{statusFeedback && (
						<div
							className={`border-b px-4 py-2 text-xs font-semibold ${
								isDark
									? "border-blue-900/50 bg-blue-950/70 text-blue-200"
									: "border-blue-200 bg-blue-50 text-blue-900"
							}`}
						>
							{statusFeedback}
						</div>
					)}

					{/* Push Notification Permission Card */}
					<div
						className={`border-b p-3.5 ${
							isDark ? "border-gray-800 bg-gray-950/40" : "border-gray-200 bg-gray-50/80"
						}`}
					>
						{pushPermission === "granted" && isSubscribed ? (
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<span className="relative flex h-2 w-2">
										<span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
										<span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
									</span>
									<span
										className={`text-xs font-bold ${
											isDark ? "text-emerald-400" : "text-emerald-700"
										}`}
									>
										Device Push Active
									</span>
								</div>
								<button
									className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
										isDark
											? "border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700 hover:text-white"
											: "border-gray-300 bg-white text-gray-700 hover:bg-gray-50 hover:text-gray-900"
									}`}
									disabled={isPending}
									onClick={handleSendTestPush}
									type="button"
								>
									Send Test Alert
								</button>
							</div>
						) : pushPermission === "denied" ? (
							<div
								className={`flex items-center gap-2 text-xs font-semibold ${
									isDark ? "text-amber-300" : "text-amber-800"
								}`}
							>
								<AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
								<span>Push notifications blocked in browser settings.</span>
							</div>
						) : pushPermission === "unsupported" ? (
							<div className={`text-xs ${isDark ? "text-gray-400" : "text-gray-500"}`}>
								Web push is not supported on this browser.
							</div>
						) : (
							<div className="flex flex-col gap-2">
								<div className="flex items-start gap-2">
									<Sparkles className="h-4 w-4 text-purple-400 shrink-0 mt-0.5" />
									<p
										className={`text-xs font-medium leading-relaxed ${
											isDark ? "text-gray-200" : "text-gray-700"
										}`}
									>
										Enable instant push alerts for 80-90d overdue warnings and official notices.
									</p>
								</div>
								<button
									className="flex items-center justify-center gap-1.5 rounded-xl bg-[#0071BC] px-3 py-1.5 font-bold text-xs text-white shadow-xs hover:bg-[#005a96] transition"
									disabled={isPending}
									onClick={handleEnablePush}
									type="button"
								>
									<Bell className="h-3.5 w-3.5" />
									<span>Enable Device Push Notifications</span>
								</button>
							</div>
						)}
					</div>

					{/* Notification Scrollable List */}
					<div
						className={`max-h-80 overflow-y-auto divide-y ${
							isDark ? "divide-gray-800/80" : "divide-gray-200"
						}`}
					>
						{notifications.length === 0 ? (
							<div className="flex flex-col items-center justify-center py-10 px-4 text-center">
								<div
									className={`flex h-12 w-12 items-center justify-center rounded-2xl mb-3 ${
										isDark ? "bg-gray-800 text-blue-400" : "bg-blue-50 text-blue-600"
									}`}
								>
									<Bell className="h-6 w-6 opacity-70" />
								</div>
								<p
									className={`font-bold text-sm ${
										isDark ? "text-white" : "text-[#0B2545]"
									}`}
								>
									You're all caught up!
								</p>
								<p
									className={`text-xs mt-1 ${
										isDark ? "text-gray-400" : "text-gray-500"
									}`}
								>
									No unread notifications or field alerts.
								</p>
							</div>
						) : (
							notifications.map((item) => {
								const isRead = item.readBy.length > 0;
								return (
									<div
										className={`group flex items-start gap-3 p-3.5 transition cursor-pointer ${
											isRead
												? isDark
													? "bg-transparent hover:bg-gray-800/50"
													: "bg-transparent hover:bg-gray-50/80"
												: isDark
													? "bg-blue-950/40 hover:bg-blue-950/60 border-l-4 border-l-[#38BDF8]"
													: "bg-blue-50/60 hover:bg-blue-50/90 border-l-4 border-l-[#0071BC]"
										}`}
										key={item.id}
										onClick={() => handleNotificationClick(item)}
									>
										<div className="mt-0.5 shrink-0">{getCategoryIcon(item.category)}</div>
										<div className="flex-1 min-w-0">
											<div className="flex items-center justify-between gap-1">
												<h4
													className={`text-xs truncate ${
														isRead
															? isDark
																? "font-semibold text-gray-300"
																: "font-semibold text-gray-800"
															: isDark
																? "font-bold text-white"
																: "font-black text-[#0B2545]"
													}`}
												>
													{item.title}
												</h4>
												<span
													className={`text-[10px] shrink-0 font-mono ${
														isDark ? "text-gray-400" : "text-gray-500"
													}`}
												>
													{formatRelativeTime(item.createdAt)}
												</span>
											</div>
											<p
												className={`text-xs line-clamp-2 mt-0.5 leading-snug ${
													isRead
														? isDark
															? "text-gray-400"
															: "text-gray-500"
														: isDark
															? "text-gray-200"
															: "text-gray-700"
												}`}
											>
												{item.body}
											</p>
											<button
												type="button"
												className={`mt-2 inline-flex items-center gap-1.5 font-bold text-[11px] px-2.5 py-1 rounded-lg transition-all ${
													isDark
														? "bg-sky-500/10 text-[#38BDF8] hover:bg-sky-500/20 border border-sky-500/30"
														: "bg-blue-50 text-[#0071BC] hover:bg-blue-100 border border-blue-200"
												}`}
												onClick={(e) => handleNotificationClick(item, e)}
											>
												<span>View details</span>
												<ExternalLink className="h-3 w-3" />
											</button>
										</div>
										{!isRead && (
											<span
												className="h-2 w-2 rounded-full bg-[#38BDF8] shadow-[0_0_8px_#38BDF8] shrink-0 mt-1.5"
												title="Unread"
											></span>
										)}
									</div>
								);
							})
						)}
					</div>

					{/* Popover Footer */}
					<div
						className={`flex items-center justify-between border-t px-4 py-3 text-[11px] ${
							isDark
								? "border-gray-800 bg-gray-950/80 text-gray-400"
								: "border-gray-200 bg-gray-50/90 text-gray-700"
						}`}
					>
						<span className="font-medium">PharmaQL Field Telemetry</span>
						<button
							className={`flex items-center gap-1 font-bold transition ${
								isDark
									? "text-blue-400 hover:text-blue-300"
									: "text-[#0071BC] hover:text-[#005a96]"
							}`}
							disabled={isPending}
							onClick={loadNotifications}
							type="button"
						>
							<RefreshCw className={`h-3 w-3 ${isPending ? "animate-spin" : ""}`} />
							<span>Refresh</span>
						</button>
					</div>
				</div>
			)}

			{/* Floating On-Screen Notification Popup */}
			{popupToast && (
				<div className="fixed bottom-5 right-5 z-50 max-w-sm w-full bg-white border-2 border-[#0071BC] rounded-2xl p-4 shadow-2xl animate-in fade-in slide-in-from-bottom-5">
					<div className="flex items-start gap-3">
						<div className="mt-0.5 shrink-0">{getCategoryIcon(popupToast.category)}</div>
						<div className="flex-1 min-w-0">
							<div className="flex items-center justify-between gap-1">
								<span className="text-[10px] uppercase font-bold text-[#0071BC]">New Notification</span>
								<button
									onClick={() => {
										if (popupToast) {
											sessionStorage.setItem(`dismissed_toast_${popupToast.id}`, "true");
										}
										setPopupToast(null);
									}}
									className="text-gray-400 hover:text-gray-600 p-1"
									type="button"
								>
									<X className="h-4 w-4" />
								</button>
							</div>
							<h4 className="font-bold text-sm text-gray-900 mt-0.5 truncate">{popupToast.title}</h4>
							<p className="text-xs text-gray-600 line-clamp-2 mt-1">{popupToast.body}</p>
							<div className="mt-3 flex items-center gap-2">
								<button
									onClick={() => {
										const target = popupToast;
										sessionStorage.setItem(`dismissed_toast_${target.id}`, "true");
										setPopupToast(null);
										handleNotificationClick(target);
									}}
									className="rounded-lg bg-[#0071BC] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#005a96] shadow-xs transition"
									type="button"
								>
									View details
								</button>
								<button
									onClick={() => {
										if (popupToast) {
											sessionStorage.setItem(`dismissed_toast_${popupToast.id}`, "true");
										}
										setPopupToast(null);
									}}
									className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 transition"
									type="button"
								>
									Dismiss
								</button>
							</div>
						</div>
					</div>
				</div>
			)}

			{/* Notification Details Modal */}
			<Dialog
				open={Boolean(selectedNotification)}
				onOpenChange={(open) => !open && setSelectedNotification(null)}
			>
				<DialogContent className="max-w-md rounded-2xl p-6 bg-white border border-gray-200 shadow-xl">
					<DialogHeader>
						<div className="flex items-center gap-2 mb-1">
							{selectedNotification && getCategoryIcon(selectedNotification.category)}
							<span className="text-xs uppercase font-extrabold tracking-wider text-gray-500">
								{selectedNotification?.category || "NOTIFICATION"}
							</span>
							<span className="text-gray-300">•</span>
							<span className="text-xs text-gray-400 font-mono">
								{selectedNotification && formatRelativeTime(selectedNotification.createdAt)}
							</span>
						</div>
						<DialogTitle className="text-lg font-black text-[#0B2545] leading-snug">
							{selectedNotification?.title}
						</DialogTitle>
					</DialogHeader>

					<div className="my-4 max-h-[300px] overflow-y-auto whitespace-pre-wrap rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm text-gray-800 leading-relaxed font-sans">
						{selectedNotification?.body}
					</div>

					<div className="flex items-center justify-end gap-2.5 pt-2 border-t border-gray-200">
						{selectedNotification?.url && (
							<button
								type="button"
								className="inline-flex items-center gap-1.5 rounded-xl bg-[#0071BC] px-4 py-2 font-bold text-xs text-white shadow-xs hover:bg-[#005a96] transition"
								onClick={() => {
									const url = selectedNotification.url!;
									setSelectedNotification(null);
									setIsOpen(false);
									router.push(url);
									if (typeof window !== "undefined" && url.includes("tab=")) {
										window.location.href = url;
									}
								}}
							>
								<span>Open Related Page</span>
								<ExternalLink className="h-3 w-3" />
							</button>
						)}
						<button
							type="button"
							className="rounded-xl border border-gray-300 px-4 py-2 font-bold text-xs text-gray-700 hover:bg-gray-100 transition"
							onClick={() => setSelectedNotification(null)}
						>
							Close
						</button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
