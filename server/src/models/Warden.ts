import mongoose, { Schema, Document } from 'mongoose';

export interface IWarden extends Document {
  username: string;
  name: string;
  passwordHash: string;
  role: 'warden';
  createdAt: Date;
}

const WardenSchema = new Schema<IWarden>(
  {
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['warden'], default: 'warden', required: true },
  },
  { timestamps: true }
);

export const Warden = mongoose.model<IWarden>('Warden', WardenSchema);
