package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

func Test_Mock_AmplifyGen3SourceUpload_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	expires := created.Add(time.Hour)

	// Source uploads have no ARN, so no tags are looked up. An expired upload is still listed and deleted.
	gomock.InOrder(
		mockSvc.EXPECT().
			ListSourceUploads(gomock.Any(), gomock.Eq(&amplifygen3.ListSourceUploadsInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListSourceUploadsOutput{
				SourceUploads: []amplifygen3types.SourceUploadSummary{
					{
						SourceUploadId:  ptr.String("upload-1"),
						SizeInBytes:     ptr.Int64(1024),
						CreatedAt:       &created,
						UploadExpiresAt: &expires,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListSourceUploads(gomock.Any(), gomock.Eq(&amplifygen3.ListSourceUploadsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListSourceUploadsOutput{
				SourceUploads: []amplifygen3types.SourceUploadSummary{
					{
						SourceUploadId:  ptr.String("upload-2"),
						SizeInBytes:     ptr.Int64(0),
						CreatedAt:       &created,
						UploadExpiresAt: &created,
					},
				},
			}, nil),
	)

	lister := &AmplifyGen3SourceUploadLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3SourceUpload)
	a.Equal("upload-1", *first.ID)
	a.Equal(int64(1024), *first.SizeInBytes)
	a.Equal(created, *first.CreatedAt)
	a.Equal(expires, *first.UploadExpiresAt)

	second := resources[1].(*AmplifyGen3SourceUpload)
	a.Equal("upload-2", *second.ID)
	a.Equal(int64(0), *second.SizeInBytes)
}

func Test_Mock_AmplifyGen3SourceUpload_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3SourceUploadLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3SourceUpload_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3Throttled("ListSourceUploads")
	mockSvc.EXPECT().
		ListSourceUploads(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3SourceUploadLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3SourceUpload_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	upload := &AmplifyGen3SourceUpload{
		ID:              ptr.String("upload-1"),
		SizeInBytes:     ptr.Int64(2048),
		CreatedAt:       &created,
		UploadExpiresAt: &created,
	}

	props := upload.Properties()

	a.Equal("upload-1", props.Get("ID"))
	a.Equal("2048", props.Get("SizeInBytes"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UploadExpiresAt"))
	a.Equal("upload-1", upload.String())
	a.Equal("", (&AmplifyGen3SourceUpload{}).String())
}

func Test_Mock_AmplifyGen3SourceUpload_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteSourceUpload(gomock.Any(), gomock.Eq(&amplifygen3.DeleteSourceUploadInput{
			SourceUploadId: ptr.String("upload-1"),
		})).
		Return(&amplifygen3.DeleteSourceUploadOutput{}, nil)

	upload := &AmplifyGen3SourceUpload{
		svc: mockSvc,
		ID:  ptr.String("upload-1"),
	}

	a.Nil(upload.Remove(context.TODO()))
}

func Test_Mock_AmplifyGen3SourceUpload_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteSourceUpload(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteSourceUpload"))

	upload := &AmplifyGen3SourceUpload{
		svc: mockSvc,
		ID:  ptr.String("upload-1"),
	}

	a.Nil(upload.Remove(context.TODO()))
}

func Test_Mock_AmplifyGen3SourceUpload_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	deleteErr := testAG3AccessDenied("DeleteSourceUpload")
	mockSvc.EXPECT().
		DeleteSourceUpload(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	upload := &AmplifyGen3SourceUpload{
		svc: mockSvc,
		ID:  ptr.String("upload-1"),
	}

	err := upload.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}
