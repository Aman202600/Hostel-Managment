import mongoose, { Schema, Document, Types } from 'mongoose';

export interface INotificationResidentItem {
  bedId: string;
  residentName: string;
  roomName: string;
  bedNumber: number;
  dueDate: string;
  daysUntilDue: number;
  paid: boolean;
}

export interface INotificationLog extends Document {
  buildingId: Types.ObjectId;
  runDateKey: string;
  unpaid: INotificationResidentItem[];
  paid: INotificationResidentItem[];
  message: string;
  read: boolean;
  createdAt: Date;
}

const NotificationLogSchema = new Schema<INotificationLog>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true, index: true },
    runDateKey: { type: String, required: true },
    unpaid: { type: [Schema.Types.Mixed] as unknown as INotificationResidentItem[], default: [] },
    paid: { type: [Schema.Types.Mixed] as unknown as INotificationResidentItem[], default: [] },
    message: { type: String, required: true },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

NotificationLogSchema.index({ buildingId: 1, runDateKey: 1 }, { unique: true });

export const NotificationLog =
  (mongoose.models.NotificationLog as mongoose.Model<INotificationLog> | undefined) ||
  mongoose.model<INotificationLog>('NotificationLog', NotificationLogSchema);
