package resources

import (
	"context"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_continuum"
)

const (
	testContinuumExceptionARN1 = "arn:aws:continuum:us-west-2:012345678901:supply-chain-policy-exception/exception1"
	testContinuumExceptionARN2 = "arn:aws:continuum:us-west-2:012345678901:supply-chain-policy-exception/exception2"
)

func Test_Mock_ContinuumSupplyChainPolicyException_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	expires := created.Add(30 * 24 * time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListSupplyChainPolicyExceptions(gomock.Any(), gomock.Eq(&continuum.ListSupplyChainPolicyExceptionsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&continuum.ListSupplyChainPolicyExceptionsOutput{
				Exceptions: []continuumtypes.PolicyExceptionSummary{
					{
						Id:        ptr.String("exception1"),
						Arn:       ptr.String(testContinuumExceptionARN1),
						Name:      ptr.String("exception-1"),
						PolicyArn: ptr.String(testContinuumPolicyARN1),
						RuleIds:   []string{"rule-1"},
						Status:    continuumtypes.ExceptionStatusActive,
						ExpiresAt: &expires,
						CreatedAt: &created,
						UpdatedAt: &created,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: ptr.String(testContinuumExceptionARN1),
			})).
			Return(&continuum.ListTagsForResourceOutput{Tags: map[string]string{"env": "test"}}, nil),
		mockSvc.EXPECT().
			ListSupplyChainPolicyExceptions(gomock.Any(), gomock.Eq(&continuum.ListSupplyChainPolicyExceptionsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&continuum.ListSupplyChainPolicyExceptionsOutput{
				Exceptions: []continuumtypes.PolicyExceptionSummary{
					{
						// An expired exception on the service-managed policy is still listed and deleted.
						Id:        ptr.String("exception2"),
						Arn:       ptr.String(testContinuumExceptionARN2),
						Name:      ptr.String("exception-2"),
						PolicyArn: ptr.String(testContinuumManagedARN),
						Status:    continuumtypes.ExceptionStatusExpired,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: ptr.String(testContinuumExceptionARN2),
			})).
			Return(&continuum.ListTagsForResourceOutput{}, nil),
	)

	lister := &ContinuumSupplyChainPolicyExceptionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*ContinuumSupplyChainPolicyException)
	a.Equal("exception1", *first.ID)
	a.Equal(testContinuumExceptionARN1, *first.ARN)
	a.Equal("exception-1", *first.Name)
	a.Equal(testContinuumPolicyARN1, *first.PolicyARN)
	a.Equal(continuumtypes.ExceptionStatusActive, first.Status)
	a.Equal(expires, *first.ExpiresAt)
	a.Equal(created, *first.CreatedAt)
	a.Equal(created, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*ContinuumSupplyChainPolicyException)
	a.Equal("exception2", *second.ID)
	a.Equal(testContinuumManagedARN, *second.PolicyARN)
	a.Equal(continuumtypes.ExceptionStatusExpired, second.Status)
	a.Empty(second.Tags)
}

func Test_Mock_ContinuumSupplyChainPolicyException_ListSupplyChainRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		ListSupplyChainPolicyExceptions(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&continuum.ListSupplyChainPolicyExceptionsOutput{}, nil)

	lister := &ContinuumSupplyChainPolicyExceptionLister{
		svc: mockSvc,
	}

	// Supply chain resources are also in a region the other Continuum resources aren't in.
	resources, err := lister.List(context.TODO(), continuumSupplyChainOnlyOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_ContinuumSupplyChainPolicyException_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	lister := &ContinuumSupplyChainPolicyExceptionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_ContinuumSupplyChainPolicyException_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		ListSupplyChainPolicyExceptions(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&continuum.ListSupplyChainPolicyExceptionsOutput{
			Exceptions: []continuumtypes.PolicyExceptionSummary{
				{Id: ptr.String("exception1"), Arn: ptr.String(testContinuumExceptionARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumAccessDenied("ListTagsForResource"))

	lister := &ContinuumSupplyChainPolicyExceptionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Nil(resources[0].(*ContinuumSupplyChainPolicyException).Tags)
}

func Test_Mock_ContinuumSupplyChainPolicyException_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	listErr := testContinuumThrottled("ListSupplyChainPolicyExceptions")
	mockSvc.EXPECT().
		ListSupplyChainPolicyExceptions(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &ContinuumSupplyChainPolicyExceptionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
	assertContinuumNotSkipped(t, err)
}

func Test_Mock_ContinuumSupplyChainPolicyException_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	exception := &ContinuumSupplyChainPolicyException{
		ID:        ptr.String("exception1"),
		ARN:       ptr.String(testContinuumExceptionARN1),
		Name:      ptr.String("exception-1"),
		PolicyARN: ptr.String(testContinuumPolicyARN1),
		Status:    continuumtypes.ExceptionStatusActive,
		ExpiresAt: &created,
		CreatedAt: &created,
		UpdatedAt: &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := exception.Properties()

	a.Equal("exception1", props.Get("ID"))
	a.Equal(testContinuumExceptionARN1, props.Get("ARN"))
	a.Equal("exception-1", props.Get("Name"))
	a.Equal(testContinuumPolicyARN1, props.Get("PolicyARN"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("ExpiresAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("exception-1", exception.String())

	a.Equal("exception1", (&ContinuumSupplyChainPolicyException{ID: ptr.String("exception1")}).String())
	a.Equal("", (&ContinuumSupplyChainPolicyException{}).String())
}

func Test_Mock_ContinuumSupplyChainPolicyException_Remove(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteSupplyChainPolicyException(gomock.Any(), gomock.Eq(&continuum.DeleteSupplyChainPolicyExceptionInput{
			Id: ptr.String("exception1"),
		})).
		Return(&continuum.DeleteSupplyChainPolicyExceptionOutput{}, nil)

	exception := &ContinuumSupplyChainPolicyException{
		svc: mockSvc,
		ID:  ptr.String("exception1"),
	}

	assert.Nil(t, exception.Remove(context.TODO()))
}

func Test_Mock_ContinuumSupplyChainPolicyException_RemoveNotFound(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteSupplyChainPolicyException(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("DeleteSupplyChainPolicyException"))

	exception := &ContinuumSupplyChainPolicyException{
		svc: mockSvc,
		ID:  ptr.String("exception1"),
	}

	assert.Nil(t, exception.Remove(context.TODO()))
}

func Test_Mock_ContinuumSupplyChainPolicyException_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testContinuumConflict("DeleteSupplyChainPolicyException"),
		testContinuumAccessDenied("DeleteSupplyChainPolicyException"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				DeleteSupplyChainPolicyException(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			exception := &ContinuumSupplyChainPolicyException{
				svc: mockSvc,
				ID:  ptr.String("exception1"),
			}

			err := exception.Remove(context.TODO())
			assert.ErrorIs(t, err, deleteErr)
			assertContinuumPlainError(t, err)
		})
	}
}
