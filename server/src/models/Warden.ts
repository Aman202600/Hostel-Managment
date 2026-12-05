import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IWarden extends Document {
  username: string;
  name: string;
  passwordHash: string;
  role: 'warden';
  buildingId?: Types.ObjectId | null;
  tenantScoped?: boolean;
  createdAt: Date;
}

const WardenSchema = new Schema<IWarden>(
  {
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['warden'], default: 'warden', required: true },
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', default: null },
    tenantScoped: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const Warden =
  (mongoose.models.Warden as mongoose.Model<IWarden> | undefined) ||
  mongoose.model<IWarden>('Warden', WardenSchema);
