import { publicReviewText } from "@/common/services/public-review-text";
import { isParticipantView } from "@/auth/participant-view-context";
import {
  Injectable,
  NotFoundException,
  Logger,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, In, LessThan, IsNull, MoreThan } from "typeorm";
import {
  Notification,
  NotificationPreference,
  PushToken,
  NotificationType,
  NotificationRecipientType,
  NotificationPriority,
} from "@/database/entities/notification.entity";
import {
  CreateNotificationDto,
  BulkNotificationDto,
  NotificationQueryDto,
  UpdatePreferencesDto,
  RegisterPushTokenDto,
  NotificationResponseDto,
  PaginatedNotificationsDto,
  NotificationCountDto,
} from "./dto/notification.dto";
import { NotificationsGateway } from "./notifications.gateway";
import { OneSignalService } from "./onesignal.service";

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(NotificationPreference)
    private readonly preferenceRepository: Repository<NotificationPreference>,
    @InjectRepository(PushToken)
    private readonly pushTokenRepository: Repository<PushToken>,
    private readonly gateway: NotificationsGateway,
    private readonly oneSignalService: OneSignalService
  ) {}

  // ============ Notification CRUD ============

  /** Retryable delivery for durable announcement jobs; the caller owns its retry cursor. */
  async deliverQueuedPush(id: string, fallback?: CreateNotificationDto): Promise<"sent" | "skipped" | "deferred"> {
    const notification = await this.notificationRepository.findOneBy({ id }) || (fallback ? this.notificationRepository.create({ ...fallback, id, expiresAt: undefined }) : null);
    if (!notification) return "skipped";
    if (notification.pushSent) return "sent";
    const preferences = await this.getOrCreatePreferences(notification.recipientId, notification.recipientType);
    if (!preferences.pushEnabled || preferences.typeSettings?.[notification.type]?.push === false || !this.oneSignalService.isConfigured()) return "skipped";
    if (this.isInQuietHours(preferences)) return "deferred";
    return this.sendPushNotification(notification, preferences);
  }

  async create(dto: CreateNotificationDto, options: { sendPush?: boolean; id?: string; forceInApp?: boolean } = {}): Promise<Notification> {
    if (options.id) {
      const existing = await this.notificationRepository.findOne({ where: { id: options.id } });
      if (existing) return existing;
    }
    // Check user preferences
    const preferences = await this.getOrCreatePreferences(
      dto.recipientId,
      dto.recipientType
    );

    // Check if in-app notifications are enabled for this type
    const typeSettings = preferences.typeSettings?.[dto.type];
    const shouldCreateInApp =
      options.forceInApp === true || (preferences.inAppEnabled && (typeSettings?.inApp !== false));

    if (!shouldCreateInApp) {
      this.logger.debug(
        `In-app notification disabled for ${dto.recipientId}:${dto.type}`
      );
      // Still return a dummy notification for consistency
      return this.notificationRepository.create(dto) as Notification;
    }

    const notification = this.notificationRepository.create({
      ...(options.id ? { id: options.id } : {}),
      recipientId: dto.recipientId,
      recipientType: dto.recipientType,
      type: dto.type,
      title: dto.title,
      body: dto.body,
      summary: dto.summary,
      data: dto.data,
      actionUrl: dto.actionUrl,
      iconName: dto.iconName,
      priority: dto.priority || NotificationPriority.NORMAL,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      groupKey: dto.groupKey,
    });

    const saved = await this.notificationRepository.save(notification);

    // Send real-time notification via WebSocket
    this.gateway.sendNotification(dto.recipientId, dto.recipientType, {
      id: saved.id,
      type: saved.type,
      title: saved.title,
      body: saved.body,
      summary: saved.summary,
      data: saved.data,
      actionUrl: saved.actionUrl,
      iconName: saved.iconName,
      priority: saved.priority,
      createdAt: saved.createdAt,
    });

    // Send push notification if enabled
    if (options.sendPush !== false) await this.sendPushNotification(saved, preferences);

    return saved;
  }

  async createBulk(dto: BulkNotificationDto, options: { sendPush?: boolean } = {}): Promise<number> {
    let created = 0;

    for (const recipientId of dto.recipientIds) {
      try {
        await this.create({
          recipientId,
          recipientType: dto.recipientType,
          type: dto.type,
          title: dto.title,
          body: dto.body,
          data: dto.data,
          actionUrl: dto.actionUrl,
          priority: dto.priority,
        }, options);
        created++;
      } catch (error) {
        this.logger.warn(
          `Failed to create notification for ${recipientId}: ${error.message}`
        );
      }
    }

    return created;
  }

  async getNotifications(
    recipientId: string,
    recipientType: NotificationRecipientType,
    query: NotificationQueryDto
  ): Promise<PaginatedNotificationsDto> {
    const { page = 1, limit = 20, unreadOnly, type } = query;

    const queryBuilder = this.notificationRepository
      .createQueryBuilder("n")
      .where("n.recipient_id = :recipientId", { recipientId })
      .andWhere("n.recipient_type = :recipientType", { recipientType })
      .andWhere("(n.expires_at IS NULL OR n.expires_at > :now)", { now: new Date() });

    if (unreadOnly) {
      queryBuilder.andWhere("n.is_read = :isRead", { isRead: false });
    }

    if (type) {
      queryBuilder.andWhere("n.type = :type", { type });
    }

    queryBuilder.orderBy("n.created_at", "DESC");

    const [notifications, total] = await queryBuilder
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    // Get unread count
    const unreadCount = await this.notificationRepository.count({
      where: {
        recipientId,
        recipientType,
        isRead: false,
      },
    });

    return {
      data: notifications.map((n) => this.mapToResponse(n)),
      total,
      unreadCount,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getUnreadCount(
    recipientId: string,
    recipientType: NotificationRecipientType
  ): Promise<NotificationCountDto> {
    const [total, unread] = await Promise.all([
      this.notificationRepository.count({
        where: { recipientId, recipientType },
      }),
      this.notificationRepository.count({
        where: { recipientId, recipientType, isRead: false },
      }),
    ]);

    return { total, unread };
  }

  async markAsRead(
    id: string,
    recipientId: string,
    recipientType: NotificationRecipientType
  ): Promise<Notification> {
    const notification = await this.notificationRepository.findOne({
      where: { id, recipientId, recipientType },
    });

    if (!notification) {
      throw new NotFoundException("Notification not found");
    }

    notification.isRead = true;
    notification.readAt = new Date();

    const updated = await this.notificationRepository.save(notification);

    // Notify client about the update
    this.gateway.sendUnreadCount(recipientId, recipientType);

    return updated;
  }

  async markAllAsRead(
    recipientId: string,
    recipientType: NotificationRecipientType
  ): Promise<number> {
    const result = await this.notificationRepository.update(
      { recipientId, recipientType, isRead: false },
      { isRead: true, readAt: new Date() }
    );

    // Notify client
    this.gateway.sendUnreadCount(recipientId, recipientType);

    return result.affected || 0;
  }

  async deleteNotification(
    id: string,
    recipientId: string,
    recipientType: NotificationRecipientType
  ): Promise<void> {
    const notification = await this.notificationRepository.findOne({
      where: { id, recipientId, recipientType },
    });

    if (!notification) {
      throw new NotFoundException("Notification not found");
    }

    await this.notificationRepository.softRemove(notification);
  }

  async deleteAllRead(
    recipientId: string,
    recipientType: NotificationRecipientType
  ): Promise<number> {
    const result = await this.notificationRepository.softDelete({
      recipientId,
      recipientType,
      isRead: true,
    });

    return result.affected || 0;
  }

  // ============ Preferences ============

  async getPreferences(
    userId: string,
    userType: NotificationRecipientType
  ): Promise<NotificationPreference> {
    return this.getOrCreatePreferences(userId, userType);
  }

  async updatePreferences(
    userId: string,
    userType: NotificationRecipientType,
    dto: UpdatePreferencesDto
  ): Promise<NotificationPreference> {
    const preferences = await this.getOrCreatePreferences(userId, userType);

    if (dto.inAppEnabled !== undefined) preferences.inAppEnabled = dto.inAppEnabled;
    if (dto.emailEnabled !== undefined) preferences.emailEnabled = dto.emailEnabled;
    if (dto.pushEnabled !== undefined) preferences.pushEnabled = dto.pushEnabled;
    if (dto.typeSettings !== undefined) {
      preferences.typeSettings = {
        ...preferences.typeSettings,
        ...dto.typeSettings,
      };
    }
    if (dto.quietHoursStart !== undefined) preferences.quietHoursStart = dto.quietHoursStart;
    if (dto.quietHoursEnd !== undefined) preferences.quietHoursEnd = dto.quietHoursEnd;
    if (dto.timezone !== undefined) preferences.timezone = dto.timezone;

    return this.preferenceRepository.save(preferences);
  }

  async getOrCreatePreferences(
    userId: string,
    userType: NotificationRecipientType
  ): Promise<NotificationPreference> {
    let preferences = await this.preferenceRepository.findOne({
      where: { userId, userType },
    });

    if (!preferences) {
      preferences = this.preferenceRepository.create({
        userId,
        userType,
        inAppEnabled: true,
        emailEnabled: true,
        pushEnabled: true,
      });
      if (!isParticipantView()) preferences = await this.preferenceRepository.save(preferences);
    }

    return preferences;
  }

  // ============ Push Tokens ============

  async registerPushToken(
    userId: string,
    userType: NotificationRecipientType,
    dto: RegisterPushTokenDto
  ): Promise<PushToken> {
    // Check if token already exists
    let token = await this.pushTokenRepository.findOne({
      where: { token: dto.token },
    });

    if (token) {
      // Update existing token
      token.userId = userId;
      token.userType = userType;
      token.deviceType = dto.deviceType;
      token.deviceName = dto.deviceName;
      token.lastActiveAt = new Date();
      token.isActive = true;
    } else {
      // Create new token
      token = this.pushTokenRepository.create({
        userId,
        userType,
        token: dto.token,
        deviceType: dto.deviceType,
        deviceName: dto.deviceName,
      });
    }

    return this.pushTokenRepository.save(token);
  }

  async removePushToken(token: string): Promise<void> {
    await this.pushTokenRepository.update({ token }, { isActive: false });
  }

  async getUserPushTokens(
    userId: string,
    userType: NotificationRecipientType
  ): Promise<PushToken[]> {
    return this.pushTokenRepository.find({
      where: { userId, userType, isActive: true },
    });
  }

  // ============ Cleanup ============

  async cleanupExpiredNotifications(): Promise<number> {
    const result = await this.notificationRepository.softDelete({
      expiresAt: LessThan(new Date()),
    });

    this.logger.log(`Cleaned up ${result.affected} expired notifications`);
    return result.affected || 0;
  }

  // ============ Helpers ============

  private mapToResponse(notification: Notification): NotificationResponseDto {
    const assessment = [NotificationType.SUBMISSION_APPROVED, NotificationType.SUBMISSION_REJECTED, NotificationType.EVALUATION_COMPLETE].includes(notification.type);
    return {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      body: assessment ? publicReviewText(notification.body)! : notification.body,
      summary: assessment ? publicReviewText(notification.summary) as string : notification.summary,
      data: assessment && notification.data ? { ...notification.data, ...(notification.data.rejectionReason && { rejectionReason: publicReviewText(notification.data.rejectionReason) }) } : notification.data,
      actionUrl: notification.actionUrl,
      iconName: notification.iconName,
      isRead: notification.isRead,
      readAt: notification.readAt,
      priority: notification.priority,
      createdAt: notification.createdAt,
    };
  }

  /**
   * Send push notification via OneSignal
   */
  private async sendPushNotification(
    notification: Notification,
    preferences: NotificationPreference
  ): Promise<"sent" | "skipped" | "deferred"> {
    // Check if push is enabled globally and for this type
    const typeSettings = preferences.typeSettings?.[notification.type];
    const shouldSendPush = preferences.pushEnabled && (typeSettings?.push !== false);

    if (!shouldSendPush) {
      this.logger.debug(
        `Push notification disabled for ${notification.recipientId}:${notification.type}`
      );
      return "skipped";
    }

    // Check quiet hours
    if (this.isInQuietHours(preferences)) {
      this.logger.debug(
        `Skipping push for ${notification.recipientId} - quiet hours active`
      );
      return "deferred";
    }

    // Build external user ID (format: recipientType:recipientId)
    const externalUserId = `${notification.recipientType}:${notification.recipientId}`;

    const result = await this.oneSignalService.sendToExternalUserIds(
      [externalUserId],
      {
        title: notification.title,
        body: notification.summary || notification.body,
        data: {
          notificationId: notification.id,
          ...notification.data,
        },
        url: notification.actionUrl,
        priority: notification.priority,
        type: notification.type,
        ...([NotificationType.ANNOUNCEMENT, NotificationType.BRIEF_SELECTED].includes(notification.type) ? { idempotencyKey: notification.id } : {}),
      }
    );

    if (result.success) {
      // Update notification to mark push as sent
      await this.notificationRepository.update(notification.id, {
        pushSent: true,
        pushSentAt: new Date(),
      });
      this.logger.debug(
        `Push sent for notification ${notification.id}, recipients: ${result.recipients}`
      );
      return "sent";
    } else {
      this.logger.warn(
        `Failed to send push for notification ${notification.id}: ${result.errors?.join(", ")}`
      );
      return "deferred";
    }
  }

  /**
   * Check if current time is within user's quiet hours
   */
  isInQuietHours(preferences: NotificationPreference): boolean {
    if (!preferences.quietHoursStart || !preferences.quietHoursEnd) {
      return false;
    }

    const now = new Date();
    const timezone = preferences.timezone || "UTC";

    try {
      // Get current time in user's timezone
      const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      const currentTime = formatter.format(now);

      const [currentHour, currentMinute] = currentTime.split(":").map(Number);
      const currentMinutes = currentHour * 60 + currentMinute;

      const [startHour, startMinute] = preferences.quietHoursStart.split(":").map(Number);
      const startMinutes = startHour * 60 + startMinute;

      const [endHour, endMinute] = preferences.quietHoursEnd.split(":").map(Number);
      const endMinutes = endHour * 60 + endMinute;

      // Handle overnight quiet hours (e.g., 22:00 to 08:00)
      if (startMinutes > endMinutes) {
        return currentMinutes >= startMinutes || currentMinutes < endMinutes;
      }

      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    } catch (error) {
      this.logger.warn(`Failed to check quiet hours: ${error.message}`);
      return false;
    }
  }
}
