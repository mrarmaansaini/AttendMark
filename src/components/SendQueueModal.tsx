import React, { useState } from 'react';
import { Check, Edit3, Send, SkipForward, User, X } from 'lucide-react';
import { SendQueueItem } from '../types/attendmark';
import { openWhatsAppLink } from '../utils/attendmarkHelpers';

interface SendQueueModalProps {
  title: string;
  items: SendQueueItem[];
  onUpdateItems: (items: SendQueueItem[]) => void;
  onClose: () => void;
}

export const SendQueueModal: React.FC<SendQueueModalProps> = ({
  title,
  items,
  onUpdateItems,
  onClose
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState('');

  if (items.length === 0) return null;

  const currentItem = items[currentIndex] || items[items.length - 1];
  const progressPct = Math.round(((currentIndex + 1) / items.length) * 100);

  const updateItemStatus = (status: SendQueueItem['status']) => {
    const next = items.map((it, idx) => (idx === currentIndex ? { ...it, status } : it));
    onUpdateItems(next);
    if (currentIndex < items.length - 1) {
      setCurrentIndex(currentIndex + 1);
    }
  };

  const handleSendWhatsApp = () => {
    if (!currentItem.recipientPhoneE164) return;
    openWhatsAppLink(currentItem.recipientPhoneE164, currentItem.messageText);
    updateItemStatus('OPENED');
  };

  const handleSaveEdit = () => {
    const next = items.map((it, idx) =>
      idx === currentIndex ? { ...it, messageText: draftText } : it
    );
    onUpdateItems(next);
    setIsEditing(false);
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-lg text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500">
              Student {currentIndex + 1} of {items.length}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-indigo-600 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Recipient Info */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
              <User className="w-5 h-5" />
            </div>
            <div>
              <p className="font-bold text-sm text-slate-900">
                {currentItem.studentName}{' '}
                <span className="text-xs font-mono text-slate-500">
                  (Roll: {currentItem.rollNo})
                </span>
              </p>
              <p className="text-xs text-slate-500">
                {currentItem.recipientName} &bull;{' '}
                <span className="font-mono">
                  {currentItem.recipientPhoneE164 || 'No phone number'}
                </span>
              </p>
            </div>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
              currentItem.status === 'OPENED' || currentItem.status === 'SENT'
                ? 'bg-emerald-100 text-emerald-700'
                : currentItem.status === 'SKIPPED'
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-slate-200 text-slate-700'
            }`}
          >
            {currentItem.status}
          </span>
        </div>

        {currentItem.skipReason && (
          <p className="text-xs text-rose-600 font-medium">{currentItem.skipReason}</p>
        )}

        {/* Message Preview / Editor */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Message Preview</span>
            {!isEditing && (
              <button
                type="button"
                onClick={() => {
                  setDraftText(currentItem.messageText);
                  setIsEditing(true);
                }}
                className="text-xs font-semibold text-indigo-600 hover:underline flex items-center space-x-1"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Message</span>
              </button>
            )}
          </div>

          {isEditing ? (
            <div className="space-y-2">
              <textarea
                rows={4}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                className="w-full p-3 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 rounded-lg"
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-line max-h-40 overflow-y-auto">
              {currentItem.messageText}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="space-y-2 pt-2">
          <button
            type="button"
            disabled={!currentItem.recipientPhoneE164 || Boolean(currentItem.skipReason)}
            onClick={handleSendWhatsApp}
            className="w-full py-3 bg-[#25D366] hover:brightness-105 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition flex items-center justify-center space-x-2 shadow-sm"
          >
            <Send className="w-4 h-4" />
            <span>Send on WhatsApp</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateItemStatus('SKIPPED')}
              className="py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition flex items-center justify-center space-x-1.5"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Skip</span>
            </button>
            <button
              type="button"
              onClick={() => updateItemStatus('SENT')}
              className="py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold text-xs rounded-xl transition flex items-center justify-center space-x-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Mark Sent</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
