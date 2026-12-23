"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShieldCheck,
  ArrowRight,
  Home,
  Car,
  Sailboat,
  Heart,
  Briefcase,
  Bike,
  Waves,
  Umbrella,
  Sparkles,
  RotateCcw,
} from "lucide-react";

export interface NavItem {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface InsuranceCategory {
  id: string;
  label: string;
  headlineWord: string;
  provider: string;
  price: number;
  currencySymbol?: string;
  billingPeriod?: string;
  badgeText: string;
  imageUrl: string;
  iconName?: string;
}

export interface BundlePolicy {
  id: string;
  label: string;
  price: number;
  iconName: string;
}

export interface SocialProof {
  countText: string;
  description: string;
  avatars: string[];
}

export interface InsuranceAgencyHeroProps {
  brandName?: string;
  logoSrc?: string;
  phone?: string;
  headlinePrefix?: string;
  subheadline?: string;
  currencySymbol?: string;
  categories?: InsuranceCategory[];
  activeCategoryId?: string;
  onCategoryChange?: (id: string) => void;
  socialProof?: SocialProof;
  navItems?: NavItem[];
  quoteCtaText?: string;
  bundlePolicies?: BundlePolicy[];
  bundleDiscountTotal?: number;
  bundleSavingsBadgeText?: string;
  bundleSubtitleText?: string;
  initialViewMode?: "category" | "bundle";
  showInnerHeader?: boolean;
  onQuoteClick?: (categoryId?: string) => void;
  className?: string;
}

const DEFAULT_CATEGORIES: InsuranceCategory[] = [
  {
    id: "health",
    label: "Health",
    headlineWord: "health",
    provider: "ClaimWise · Cashless Care",
    price: 549,
    currencySymbol: "₹",
    billingPeriod: "/mo",
    badgeText: "₹10L family cover · cashless",
    imageUrl:
      "https://cdn.21st.dev/assets/mirror/1b/1b515ca90086837f737dd509cc7a66e08bdfc3828834a36d5b679a5d5ba12efd.jpg",
    iconName: "Heart",
  },
  {
    id: "life",
    label: "Life",
    headlineWord: "family",
    provider: "ClaimWise · Term Shield",
    price: 499,
    currencySymbol: "₹",
    billingPeriod: "/mo",
    badgeText: "₹1Cr term protection",
    imageUrl:
      "https://cdn.21st.dev/assets/mirror/f2/f245eba622d1baa5781a043dd90a828ec8ebdd27d98d241aa077f318c0d4c637.jpg",
    iconName: "Home",
  },
  {
    id: "motor",
    label: "Motor",
    headlineWord: "drive",
    provider: "ClaimWise · Zero-Dep",
    price: 399,
    currencySymbol: "₹",
    billingPeriod: "/mo",
    badgeText: "Comprehensive car & bike cover",
    imageUrl:
      "https://cdn.21st.dev/assets/mirror/23/230c93f8367e8ac0795f1b61c197da2f8591f7c76ec7ff4012cd04bc15308119.jpg",
    iconName: "Car",
  },
];

const DEFAULT_BUNDLE_POLICIES: BundlePolicy[] = [
  { id: "bundle-health", label: "Health", price: 549, iconName: "Heart" },
  { id: "bundle-life", label: "Life", price: 499, iconName: "Home" },
  { id: "bundle-motor", label: "Motor", price: 399, iconName: "Car" },
  { id: "bundle-travel", label: "Travel", price: 199, iconName: "Sailboat" },
  { id: "bundle-business", label: "Business", price: 699, iconName: "Briefcase" },
  { id: "bundle-bike", label: "Two-Wheeler", price: 149, iconName: "Bike" },
  { id: "bundle-home", label: "Home", price: 299, iconName: "Waves" },
  { id: "bundle-umbrella", label: "Top-Up", price: 179, iconName: "Umbrella" },
];

const DEFAULT_SOCIAL_PROOF: SocialProof = {
  countText: "2,300+",
  description: "families covered with ClaimWise",
  avatars: [
    "https://cdn.21st.dev/assets/mirror/25/257bcf818acd9e23d260149faed403e73c8b7d785db6bf127246741a288b5d84.jpg",
    "https://cdn.21st.dev/assets/mirror/b8/b8c94092491152f0382fcc8f1e7d89c0bf7bd7668611e2cfddec6f26e30c8e25.jpg",
    "https://cdn.21st.dev/assets/mirror/c1/c1e918401d72a2993ff45a47e8a079282db566f43a6b8e9d16c8e1803c19f893.jpg",
  ],
};

function renderPolicyIcon(name?: string, size: number = 16, className?: string) {
  switch (name) {
    case "Home":
      return <Home size={size} className={className} />;
    case "Car":
      return <Car size={size} className={className} />;
    case "Sailboat":
      return <Sailboat size={size} className={className} />;
    case "Heart":
      return <Heart size={size} className={className} />;
    case "Briefcase":
      return <Briefcase size={size} className={className} />;
    case "Bike":
      return <Bike size={size} className={className} />;
    case "Waves":
      return <Waves size={size} className={className} />;
    case "Umbrella":
      return <Umbrella size={size} className={className} />;
    default:
      return <ShieldCheck size={size} className={className} />;
  }
}

export function InsuranceAgencyHero({
  brandName = "ClaimWise",
  headlinePrefix = "We cover your",
  subheadline = "One life, every policy. Explore clear, flexible cover for your health, family, and the journeys ahead.",
  currencySymbol = "₹",
  categories = DEFAULT_CATEGORIES,
  activeCategoryId,
  onCategoryChange,
  socialProof = DEFAULT_SOCIAL_PROOF,
  bundlePolicies = DEFAULT_BUNDLE_POLICIES,
  bundleDiscountTotal = 2526,
  bundleSavingsBadgeText = "Save ₹446/mo",
  bundleSubtitleText = "8 policies, one bundle, 15% off",
  initialViewMode = "category",
  onQuoteClick,
  className,
}: InsuranceAgencyHeroProps) {
  const [internalActiveId, setInternalActiveId] = useState(
    categories[0]?.id || "health"
  );
  const [viewMode, setViewMode] = useState<"category" | "bundle">(
    initialViewMode
  );
  const [isConsolidated, setIsConsolidated] = useState(false);

  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  const currentActiveId = activeCategoryId ?? internalActiveId;
  const activeCategory =
    categories.find((c) => c.id === currentActiveId) || categories[0];

  const handleSelectCategory = (id: string) => {
    setInternalActiveId(id);
    if (onCategoryChange) {
      onCategoryChange(id);
    }
    if (viewMode === "bundle") {
      setViewMode("category");
    }
  };

  const handleQuoteAction = (categoryId?: string) => {
    if (onQuoteClick) {
      onQuoteClick(categoryId ?? currentActiveId);
    }
  };

  const totalRawBundle = bundlePolicies.reduce((acc, curr) => acc + curr.price, 0);

  useEffect(() => {
    if (viewMode === "bundle") {
      const timer = setTimeout(() => {
        setIsConsolidated(true);
      }, 1500);
      return () => clearTimeout(timer);
    } else {
      setIsConsolidated(false);
    }
  }, [viewMode]);

  return (
    <section className={`cw-hero-wrap ${className ?? ""}`}>
      <div className="cw-hero-frame">
        <AnimatePresence mode="wait">
          {viewMode === "category" ? (
            <motion.div
              key="category-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35 }}
              className="cw-hero-stage"
            >
              <div className="cw-hero-bg">
                <AnimatePresence mode="sync">
                  <motion.div
                    key={activeCategory.id}
                    initial={{ opacity: 0.25, scale: 1.03 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
                    className="cw-hero-bg-img"
                    style={{ backgroundImage: `url(${activeCategory.imageUrl})` }}
                  />
                </AnimatePresence>
                <div className="cw-hero-overlay" />
              </div>

              <div className="cw-hero-center">
                <h1 className="cw-hero-title">
                  <span>{headlinePrefix} </span>
                  <span className="cw-hero-word-wrap">
                    <AnimatePresence mode="wait">
                      <motion.span
                        key={activeCategory.headlineWord}
                        initial={{ opacity: 0, y: 20, filter: "blur(6px)" }}
                        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                        exit={{ opacity: 0, y: -20, filter: "blur(6px)" }}
                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        className="cw-hero-word"
                      >
                        {activeCategory.headlineWord}
                      </motion.span>
                    </AnimatePresence>
                    <span className="cw-hero-dot">.</span>
                  </span>
                </h1>

                <p className="cw-hero-sub">{subheadline}</p>

                <motion.div
                  animate={{ y: [0, -5, 0] }}
                  transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                  className="cw-hero-badge-wrap"
                >
                  <AnimatePresence mode="wait">
                    <motion.button
                      type="button"
                      key={activeCategory.id + "-badge"}
                      initial={{ opacity: 0, y: 12, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -12, scale: 0.94 }}
                      transition={{ duration: 0.32 }}
                      onClick={() => handleQuoteAction(activeCategory.id)}
                      className="cw-hero-badge"
                    >
                      <span className="cw-hero-pulse" aria-hidden="true" />
                      <span>{activeCategory.badgeText}</span>
                      <ArrowRight size={16} />
                    </motion.button>
                  </AnimatePresence>
                </motion.div>
              </div>

              <div className="cw-hero-bottom">
                <div className="cw-hero-proof">
                  <div className="cw-hero-proof-count">{socialProof.countText}</div>
                  <div className="cw-hero-proof-desc">{socialProof.description}</div>
                  <div className="cw-hero-avatars">
                    {socialProof.avatars.map((avatar, idx) => (
                      <img key={idx} src={avatar} alt="Customer family" className="cw-hero-avatar" />
                    ))}
                  </div>
                </div>

                <div className="cw-hero-dock">
                  {categories.map((cat) => {
                    const isActive = cat.id === currentActiveId;
                    const sym = cat.currencySymbol ?? currencySymbol;

                    if (isActive) {
                      return (
                        <motion.div
                          key={cat.id}
                          layout
                          transition={{ type: "spring", stiffness: 320, damping: 28 }}
                          className="cw-dock-active"
                        >
                          <img src={cat.imageUrl} alt={cat.label} className="cw-dock-thumb" />
                          <div className="cw-dock-info">
                            <div className="cw-dock-title">
                              {renderPolicyIcon(cat.iconName, 15, "cw-dock-accent")}
                              <span>{cat.label}</span>
                            </div>
                            <div className="cw-dock-provider">{cat.provider}</div>
                            <div className="cw-dock-price">
                              <strong>{sym}{cat.price}</strong>
                              <span>{cat.billingPeriod || "/mo"}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleQuoteAction(cat.id)}
                            className="cw-dock-go"
                            aria-label={`Explore ${cat.label}`}
                          >
                            <ArrowRight size={16} />
                          </button>
                        </motion.div>
                      );
                    }

                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => handleSelectCategory(cat.id)}
                        className="cw-dock-card"
                      >
                        <img src={cat.imageUrl} alt={cat.label} className="cw-dock-card-img" />
                        <div className="cw-dock-card-fade" />
                        <div className="cw-dock-card-label">
                          {renderPolicyIcon(cat.iconName, 14)}
                          <span>{cat.label}</span>
                        </div>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => setViewMode("bundle")}
                    className="cw-dock-bundle"
                  >
                    <span className="cw-dock-bundle-icon">
                      <Sparkles size={16} />
                    </span>
                    <strong>Bundle all 8</strong>
                    <span>Save 15%</span>
                  </button>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="bundle-view"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.4 }}
              className="cw-bundle-stage"
            >
              <div className="cw-bundle-controls">
                <button
                  type="button"
                  onClick={() => setIsConsolidated(!isConsolidated)}
                  className="cw-bundle-btn cw-bundle-btn-light"
                >
                  <RotateCcw size={15} />
                  <span>{isConsolidated ? "Radiating Network" : "Consolidate Bundle"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("category")}
                  className="cw-bundle-btn cw-bundle-btn-dark"
                >
                  Back to Hero
                </button>
              </div>

              <h2 className="cw-bundle-title">
                {isConsolidated
                  ? "Bundle all eight and pay less"
                  : `Every policy connected through ${brandName}`}
                <span className="cw-hero-dot">.</span>
              </h2>

              <div className="cw-bundle-orbit">
                <svg className="cw-bundle-svg" viewBox="-220 -220 440 440" aria-hidden="true">
                  <AnimatePresence>
                    {!isConsolidated &&
                      bundlePolicies.map((policy, idx) => {
                        const angle = (idx * (360 / bundlePolicies.length) - 90) * (Math.PI / 180);
                        const radius = 155;
                        const x = Math.round(Math.cos(angle) * radius);
                        const y = Math.round(Math.sin(angle) * radius);
                        return (
                          <motion.line
                            key={policy.id + "-spoke"}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 0.55 }}
                            exit={{ opacity: 0 }}
                            x1="0"
                            y1="0"
                            x2={x}
                            y2={y}
                            stroke="#9ca3af"
                            strokeWidth="2"
                            strokeDasharray="5 5"
                          />
                        );
                      })}
                  </AnimatePresence>
                </svg>

                <AnimatePresence>
                  {!isConsolidated &&
                    bundlePolicies.map((policy, idx) => {
                      const angle = (idx * (360 / bundlePolicies.length) - 90) * (Math.PI / 180);
                      const radius = 155;
                      const x = Math.round(Math.cos(angle) * radius);
                      const y = Math.round(Math.sin(angle) * radius);
                      return (
                        <motion.button
                          type="button"
                          key={policy.id}
                          initial={{ scale: 0, opacity: 0, x: 0, y: 0 }}
                          animate={{ scale: 1, opacity: 1, x, y }}
                          exit={{ scale: 0, opacity: 0, x: 0, y: 0 }}
                          transition={{ type: "spring", stiffness: 280, damping: 24, delay: idx * 0.03 }}
                          className="cw-bundle-node"
                          onClick={() => setIsConsolidated(true)}
                        >
                          {renderPolicyIcon(policy.iconName, 20)}
                          <strong>{policy.label}</strong>
                          <span>{currencySymbol}{policy.price}/mo</span>
                        </motion.button>
                      );
                    })}
                </AnimatePresence>

                <motion.div
                  layout
                  transition={{ type: "spring", stiffness: 240, damping: 26 }}
                  className={isConsolidated ? "cw-bundle-result" : "cw-bundle-center"}
                  onClick={() => {
                    if (!isConsolidated) setIsConsolidated(true);
                  }}
                >
                  {!isConsolidated ? (
                    <ShieldCheck size={38} />
                  ) : (
                    <>
                      <div className="cw-bundle-shield">
                        <ShieldCheck size={26} />
                      </div>
                      <div className="cw-bundle-old">{currencySymbol}{totalRawBundle}</div>
                      <div className="cw-bundle-new">
                        <span className="cw-bundle-sym">{currencySymbol}</span>
                        <strong>{bundleDiscountTotal}</strong>
                        <span className="cw-bundle-per">/mo</span>
                      </div>
                      <div className="cw-bundle-tags">
                        <span className="cw-bundle-save">{bundleSavingsBadgeText}</span>
                        <span>{bundleSubtitleText}</span>
                      </div>
                      <button type="button" onClick={() => handleQuoteAction()} className="cw-bundle-cta">
                        <span>Get your bundled quote</span>
                        <ArrowRight size={18} />
                      </button>
                    </>
                  )}
                </motion.div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

export default InsuranceAgencyHero;
