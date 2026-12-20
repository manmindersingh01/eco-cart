export { createDatabase, type Database, type Transaction } from './db/client.ts'
export { withContext, type RequestContext } from './db/context.ts'
export { checkDatabase, createPool, type DatabasePool } from './db/pool.ts'
export * as schema from './db/schema/index.ts'
export { requireEnv } from './env.ts'
export {
  findOpenPayoutReservation,
  getPayoutBatch,
  getPayoutSchedule,
  retryPayoutRun,
} from './modules/ledger/payout-batches.ts'
export {
  PREPARE_PAYOUTS_QUEUE,
  registerPayoutJobs,
} from './modules/ledger/payout-jobs.ts'

export {
  ConflictError,
  ForbiddenError,
  NotConfiguredError,
  NotFoundError,
  NotSignedInError,
  TooManyRequestsError,
  UnavailableError,
  ValidationError,
} from './errors.ts'
export { QUEUES } from './jobs.ts'
export {
  startJobQueue,
  type JobQueue,
  type QueueCounts,
  type QueueDefinition,
} from './lib/queue.ts'
export {
  isPlaceholderEmail,
  rolesOf,
  type AccountRole,
  type Auth,
} from './modules/auth/auth.ts'
export { loadAuthConfig, type AuthConfig } from './modules/auth/config.ts'
export {
  createAppAuth,
  ensureAdministrator,
  resolveRequestContext,
  SellerAccountNotReadyError,
  SellerSuspendedError,
  type RequestArea,
} from './modules/auth/service.ts'
export {
  createAccountDirectory,
  type Account,
  type AccountDirectory,
} from './modules/auth/accounts.ts'
export { loadNotificationConfig } from './modules/notifications/config.ts'
export { registerNotificationJobs } from './modules/notifications/jobs.ts'
export {
  listUndeliveredEmails,
  retryEmail,
  STUCK_EMAIL_MINUTES,
  type EmailState,
  type OutboxEmailView,
} from './modules/notifications/outbox.ts'
export {
  listFailedJobs,
  listJobQueues,
  retryFailedJob,
  type FailedJobView,
} from './modules/background-jobs/service.ts'
export {
  settingKeys,
  type CompanyDetails,
  type SettingKey,
  type SettingValue,
} from './modules/settings/definitions.ts'
export {
  confirmPaymentSettingsChange,
  requestPaymentSettingsChange,
  getSetting,
  listSettings,
  updateSetting,
  type SettingView,
} from './modules/settings/service.ts'
export {
  approveSeller,
  createSeller,
  getOwnSeller,
  getSeller,
  listSellers,
  reinstateSeller,
  rejectSeller,
  suspendSeller,
  updateOwnContacts,
  updateSeller,
  type SellerDetail,
  type SellerServices,
  type SellerSummary,
} from './modules/sellers/service.ts'
export type { SellerStatus, SellerView } from './modules/sellers/types.ts'
// A buyer applies to sell (decided 20 October 2026).
export {
  applyToSell,
  getOwnApplication,
  updateOwnApplication,
} from './modules/sellers/applications.ts'
export {
  acceptSellerDocument,
  addDocumentFile,
  cancelSellerDocument,
  CHECK_DOCUMENT_QUEUE,
  createDocumentUpload,
  getDocumentDownload,
  getDocumentRequest,
  listDocumentsToReview,
  listOwnDocumentRequests,
  listSellerDocumentRequests,
  rejectSellerDocument,
  requestSellerDocuments,
} from './modules/sellers/documents.ts'
export {
  DOCUMENT_CONTENT_TYPES,
  DOCUMENT_TYPES,
  MAX_DOCUMENT_BYTES,
  type DocumentContentType,
  type DocumentDownload,
  type DocumentFileStatus,
  type DocumentFileView,
  type DocumentRequestStatus,
  type DocumentRequestView,
  type DocumentToReview,
  type DocumentType,
  type DocumentUpload,
} from './modules/sellers/types.ts'
export {
  getOwnBankAccount,
  getSellerBankAccount,
  setSellerBankAccount,
} from './modules/ledger/bank-accounts.ts'
export { loadLedgerConfig, type LedgerConfig } from './modules/ledger/config.ts'
export {
  getOwnLedger,
  getSellerLedger,
  listSellerBalances,
} from './modules/ledger/entries.ts'
export {
  recordAdjustment,
  recordPayout,
  resolvePayoutBatchItem,
  type RecordedEntry,
} from './modules/ledger/payouts.ts'
export {
  getSettlementStatement,
  getSettlementStatementDownload,
  listOwnStatements,
  listSellerStatements,
  MAKE_STATEMENT_QUEUE,
  requestOwnStatement,
  requestSellerStatement,
} from './modules/ledger/statements.ts'
export {
  makeSettlementStatement,
  registerLedgerJobs,
  type LedgerJobDependencies,
} from './modules/ledger/jobs.ts'
export type {
  BankAccountView,
  LedgerEntryType,
  LedgerEntryView,
  SellerBalance,
  SellerLedger,
  SettlementStatementDownload,
  SettlementStatementStatus,
  SettlementStatementView,
} from './modules/ledger/types.ts'
export {
  addReturnPhoto,
  attachReturnPhotos,
  CHECK_RETURN_PHOTO_QUEUE,
  createReturnPhotoUpload,
  getReturnPhoto,
  getReturnPhotoDownload,
} from './modules/returns/photos.ts'
export {
  MAX_PHOTOS_PER_RETURN,
  type ReturnPhotoDownload,
  type ReturnPhotoStatus,
  type ReturnPhotoUpload,
  type ReturnPhotoView,
} from './modules/returns/types.ts'
export type { Page } from './lib/pagination.ts'
export {
  createCategory,
  deleteCategory,
  getCategoryTree,
  getFullCategoryTree,
  loadCategoryTree,
  updateCategory,
} from './modules/catalogue/categories.ts'
export {
  createBrand,
  deleteBrand,
  listAllBrands,
  listBrands,
  updateBrand,
} from './modules/catalogue/brands.ts'
export {
  buildCategoryTree,
  MAX_CATEGORY_DEPTH,
  type CategoryTree,
} from './modules/catalogue/tree.ts'
export type {
  BrandListOptions,
  BrandView,
  CategoryNode,
  CategoryView,
  NewBrand,
  NewCategory,
  PublicBrand,
  PublicCategory,
} from './modules/catalogue/types.ts'
export {
  addVariant,
  createProduct,
  deleteProduct,
  deleteVariant,
  getOwnProduct,
  listOwnProducts,
  updateProduct,
  updateVariant,
  type PhotoAddresses,
} from './modules/catalogue/products.ts'
export {
  addImage,
  createImageUpload,
  MAX_IMAGES_PER_PRODUCT,
  PROCESS_IMAGE_QUEUE,
  removeImage,
  setImageOrder,
  updateImage,
} from './modules/catalogue/images.ts'
export {
  addVideo,
  createVideoUpload,
  PROCESS_VIDEO_QUEUE,
  removeVideo,
} from './modules/catalogue/videos.ts'
export {
  MAX_VIDEO_SECONDS,
  MAX_VIDEO_UPLOAD_BYTES,
  VIDEO_CONTENT_TYPES,
} from './lib/videos.ts'
export type {
  ImageUpload,
  ImageView,
  NewProduct,
  NewVariant,
  PackageSize,
  ProductStatus,
  ProductSummary,
  ProductView,
  VariantView,
  VideoView,
} from './modules/catalogue/types.ts'
export { MAX_PACKAGE_CM, MAX_PACKAGE_GRAMS } from './modules/catalogue/types.ts'
export {
  createImport,
  createImportUpload,
  getImport,
  getImportErrorReport,
  listImports,
  READ_IMPORT_QUEUE,
  RUN_IMPORT_QUEUE,
  setImportMapping,
} from './modules/imports/service.ts'
export {
  IMPORT_FIELD_INFO,
  IMPORT_FIELDS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  type ImportErrorReport,
  type ImportField,
  type ImportFieldInfo,
  type ImportFileType,
  type ImportStatus,
  type ImportSummary,
  type ImportUpload,
  type ImportView,
} from './modules/imports/types.ts'
export {
  approveProduct,
  archiveProduct,
  getProductForReview,
  listReviewQueue,
  moveToDraft,
  rejectProduct,
  submitProduct,
  takeDownProduct,
} from './modules/catalogue/moderation.ts'
export {
  screenListing,
  SCREEN_LISTING_QUEUE,
  type ScreeningDependencies,
} from './modules/catalogue/screening.ts'
export type {
  ProductForReview,
  ReviewQueueItem,
  ReviewView,
  RiskLevel,
  ScreeningFlag,
} from './modules/catalogue/types.ts'
export type { SellerLabel } from './modules/sellers/service.ts'
export {
  cancelInvoices,
  getInvoiceDownload,
  issueInvoices,
  listOrderInvoices,
  listOwnInvoices,
  RENDER_INVOICE_QUEUE,
  rerenderInvoice,
} from './modules/invoices/service.ts'
export type {
  InvoiceDownload,
  InvoiceSummary,
  IssuedInvoice,
} from './modules/invoices/types.ts'
export {
  createObjectStorage,
  loadStorageConfig,
  type ObjectStorage,
  type StorageConfig,
  type UploadForm,
} from './lib/storage.ts'
export {
  activeBrandIds,
  getCategoryPage,
  getHomePage,
  getPublicProduct,
  listingFilters,
  listPublicProducts,
  listSimilarProducts,
  queryObject,
  SIMILAR_PRODUCTS,
  type ListMatch,
  type ListSort,
  type ProductListQuery,
  type SimilarProducts,
  type VectorMatch,
  type WordMatch,
} from './modules/catalogue/storefront.ts'
export type {
  CategoryLink,
  CategoryPage,
  HomeSection,
  ProductCard,
  ProductFilters,
  PublicImage,
  PublicProduct,
  PublicVariant,
  PublicVideo,
  StorefrontSort,
} from './modules/catalogue/storefront-types.ts'
export {
  getPublicSellers,
  type PublicSeller,
} from './modules/sellers/service.ts'
export {
  consumeSearchAllowance,
  listSearchGaps,
  searchProducts,
} from './modules/search/service.ts'
export type { SearchGap, SearchResult } from './modules/search/types.ts'
// Search by meaning and by photo, and product embeddings (backend spec step 18).
export {
  naturalSearch,
  type NaturalSearchDependencies,
  type NaturalSearchResult,
  type UnderstoodQuery,
} from './modules/search/natural.ts'
export {
  createSearchPhotoUpload,
  MAX_SEARCH_PHOTO_BYTES,
  searchByPhoto,
  type PhotoSearchDependencies,
  type SearchPhotoUpload,
} from './modules/search/photos.ts'
// The shopping assistant (backend spec step 20).
export {
  askAssistant,
  ASSISTANT_LIMIT,
  consumeAssistantAllowance,
  type AssistantDependencies,
} from './modules/assistant/service.ts'
export type {
  AssistantAnswer,
  ComparisonPoint,
} from './modules/assistant/types.ts'
export {
  EMBED_MISSING_QUEUE,
  EMBED_PRODUCT_QUEUE,
  embedProduct,
  queueMissingEmbeddings,
} from './modules/catalogue/embeddings.ts'
export { clientAddress, trustedProxyCount } from './lib/client-address.ts'
export { IMAGE_SIZES, type ImageSize } from './lib/images.ts'
export {
  CLEAR_CACHE_INVALIDATIONS_QUEUE,
  invalidateStorefront,
  registerStorefrontCacheJobs,
  storefrontTags,
  type StorefrontChange,
} from './modules/catalogue/storefront-cache.ts'
export {
  addAddress,
  deleteAddress,
  getAddress,
  getShippingAddress,
  listAddresses,
  MAX_ADDRESSES,
  updateAddress,
} from './modules/addresses/service.ts'
export type {
  AddressUpdate,
  AddressView,
  NewAddress,
} from './modules/addresses/types.ts'
export {
  GST_STATES,
  isGstStateCode,
  stateName,
  type GstState,
} from './lib/states.ts'
// AI client, request log, cache, and daily limits (backend spec step 17).
export {
  AiProviderError,
  AiReplyError,
  type AiEndpoint,
  type AiUsage,
  type ModelReply,
} from './lib/ai/client.ts'
export type {
  ChatOptions,
  JsonPrompt,
  TextModel,
  VisionModel,
} from './lib/ai/chat.ts'
export {
  EMBEDDING_DIMENSIONS,
  type EmbedInput,
  type EmbedInputType,
  type Embedder,
} from './lib/ai/embed.ts'
export {
  createAiModels,
  type AiModels,
  type AiSettings,
} from './lib/ai/index.ts'
export { loadAiConfig } from './lib/ai/config.ts'
export {
  callAi,
  queueAiCall,
  runQueuedAiCall,
  type AiAnswer,
  type AiCall,
  type AiQueuedCall,
  type QueuedAiCall,
} from './modules/ai/service.ts'
export {
  getAiUsage,
  type AiUsageLine,
  type AiUsageReport,
} from './modules/ai/queries.ts'
export type { AiFeature, AiRequestStatus } from './modules/ai/types.ts'
// The listing builder (backend spec step 19).
export {
  DRAFT_LISTING_QUEUE,
  getListingDraft,
  requestListingDraft,
  writeListingDraft,
  type ListingDraftView,
} from './modules/catalogue/drafts.ts'
export type { ListingSuggestion } from './modules/catalogue/types.ts'
export {
  addCartItem,
  applyCoupon,
  getCart,
  removeCartItem,
  removeCoupon,
  setCartItemQuantity,
  type Shopper,
} from './modules/cart/service.ts'
export {
  createCoupon,
  getCoupon,
  listCoupons,
  updateCoupon,
} from './modules/cart/coupons.ts'
export {
  GUEST_CART_DAYS,
  MAX_CART_LINES,
  MAX_LINE_QUANTITY,
  type CartCoupon,
  type CartLine,
  type CartView,
  type CouponUpdate,
  type CouponView,
  type NewCoupon,
} from './modules/cart/types.ts'
export { formatRupees } from './lib/money.ts'
export {
  checkoutOptions,
  placeOrder,
  resumeOnlinePayment,
  type BuyerAccount,
  type PlacedOrder,
} from './modules/checkout/service.ts'
export {
  confirmCheckoutPayment,
  confirmOrderPayment,
  handleRazorpayWebhook,
  type ConfirmationOutcome,
  type PaymentResult,
  type WebhookOutcome,
} from './modules/payments/service.ts'
export {
  EXPIRE_UNPAID_QUEUE,
  expireUnpaidOrders,
  registerOrderJobs,
} from './modules/orders/jobs.ts'
export {
  REMOVE_STALE_GUEST_CARTS_QUEUE,
  registerCartJobs,
  removeStaleGuestCarts,
} from './modules/cart/jobs.ts'
export {
  REMOVE_EXPIRED_RATE_LIMITS_QUEUE,
  registerRateLimitJobs,
  removeExpiredRateLimits,
} from './modules/rate-limits/jobs.ts'
export {
  createRazorpay,
  loadRazorpayConfig,
  type Razorpay,
  type RazorpayConfig,
} from './lib/razorpay.ts'
// Reviews, content pages, and the storefront footer (backend spec step 16).
export {
  getOwnReview,
  listProductReviews,
  listReviews,
  setReviewStatus,
  updateOwnReview,
  writeReview,
} from './modules/reviews/service.ts'
export type {
  AdminReview,
  AdminReviewOptions,
  OwnReview,
  PublicReview,
  ReviewStatus,
} from './modules/reviews/types.ts'
export {
  getContentPage,
  getPublishedContentPage,
  listContentPages,
  saveContentPage,
} from './modules/content/service.ts'
export {
  CONTENT_PAGES,
  CONTENT_SLUGS,
  type ContentPageView,
  type ContentSlug,
  type PublicContentPage,
} from './modules/content/types.ts'
export {
  getPublicCompanyDetails,
  type PublicCompanyDetails,
} from './modules/settings/service.ts'
export {
  findProductOnSale,
  getProductLabels,
  type ProductLabel,
} from './modules/catalogue/storefront.ts'
// Orders after checkout (backend spec step 13).
export {
  cancelOrderAsAdmin,
  cancelOwnOrder,
  recordCancellationRefund,
  dispatchLines,
  markShipmentDelivered,
} from './modules/orders/fulfilment.ts'
// Courier booking with Shiprocket (backend spec step 21).
export {
  applyCourierReport,
  BOOK_COURIER_QUEUE,
  bookCourier,
  cancelCourierBooking,
  getShippingLabel,
  handleCourierWebhook,
  labelKey,
  REFRESH_TRACKING_QUEUE,
  refreshCourierTracking,
  requestCourierBooking,
  type CourierJobDependencies,
  type CourierReportResult,
} from './modules/orders/courier.ts'
export { registerCourierJobs } from './modules/orders/courier-jobs.ts'
export {
  courierOutcome,
  createShiprocket,
  loadShiprocketConfig,
  readCourierWebhook,
  SHIPROCKET_API_URL,
  shiprocketTrackingUrl,
  ShiprocketError,
  type CourierOutcome,
  type CourierReport,
  type Shiprocket,
  type ShiprocketConfig,
} from './lib/shiprocket.ts'
export {
  findVerifiedPurchase,
  getAdminOrder,
  getBuyerOrder,
  getSellerOrder,
  listAdminOrders,
  listBuyerOrders,
  listSellerOrders,
} from './modules/orders/views.ts'
export type {
  AdminOrderSummary,
  AdminOrderView,
  BuyerOrderSummary,
  BuyerOrderView,
  CourierBookingRequest,
  DispatchRequest,
  LineStatus,
  OrderLineView,
  OrderProgress,
  PaymentState,
  SellerOrderSummary,
  SellerOrderTab,
  SellerOrderView,
  ParcelView,
  SellerParcelView,
  ShipmentStatus,
  ShipmentView,
  TrackingEventView,
  VerifiedPurchase,
} from './modules/orders/types.ts'
// Returns and refunds (backend spec step 15).
export {
  approveReturn,
  getReturn,
  listOwnReturns,
  listReturns,
  listSellerReturns,
  openReturn,
  recordReturnRefund,
  rejectReturn,
} from './modules/returns/service.ts'
export {
  RETURN_REASONS,
  RETURN_STATUSES,
  type RefundRecord,
  type ReturnReason,
  type ReturnStatus,
  type ReturnView,
} from './modules/returns/types.ts'
export { acknowledgeSellerOrder } from './modules/orders/acknowledgement.ts'
