package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_continuum"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

func Test_Mock_ContinuumTargetDomain_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	// The list output has no ARN, so no tags are looked up.
	gomock.InOrder(
		mockSvc.EXPECT().
			ListTargetDomains(gomock.Any(), gomock.Eq(&continuum.ListTargetDomainsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&continuum.ListTargetDomainsOutput{
				TargetDomainSummaries: []continuumtypes.TargetDomainSummary{
					{
						TargetDomainId:     ptr.String("domain1"),
						DomainName:         ptr.String("app.example.com"),
						VerificationStatus: continuumtypes.TargetDomainStatusVerified,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTargetDomains(gomock.Any(), gomock.Eq(&continuum.ListTargetDomainsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&continuum.ListTargetDomainsOutput{
				TargetDomainSummaries: []continuumtypes.TargetDomainSummary{
					{
						TargetDomainId:     ptr.String("domain2"),
						DomainName:         ptr.String("api.example.com"),
						VerificationStatus: continuumtypes.TargetDomainStatusPending,
					},
				},
			}, nil),
	)

	lister := &ContinuumTargetDomainLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*ContinuumTargetDomain)
	a.Equal("domain1", *first.ID)
	a.Equal("app.example.com", *first.DomainName)
	a.Equal(continuumtypes.TargetDomainStatusVerified, first.VerificationStatus)

	second := resources[1].(*ContinuumTargetDomain)
	a.Equal("domain2", *second.ID)
	a.Equal(continuumtypes.TargetDomainStatusPending, second.VerificationStatus)
}

func Test_Mock_ContinuumTargetDomain_ListUnsupportedRegion(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	lister := &ContinuumTargetDomainLister{
		svc: mockSvc,
	}

	for _, opts := range []*nuke.ListerOpts{continuumUnsupportedOpts, continuumSupplyChainOnlyOpts} {
		resources, err := lister.List(context.TODO(), opts)
		assert.Nil(t, err, opts.Region.Name)
		assert.Empty(t, resources, opts.Region.Name)
	}
}

func Test_Mock_ContinuumTargetDomain_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	listErr := testContinuumThrottled("ListTargetDomains")
	mockSvc.EXPECT().
		ListTargetDomains(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &ContinuumTargetDomainLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
	assertContinuumNotSkipped(t, err)
}

func Test_Mock_ContinuumTargetDomain_Properties(t *testing.T) {
	a := assert.New(t)

	domain := &ContinuumTargetDomain{
		ID:                 ptr.String("domain1"),
		DomainName:         ptr.String("app.example.com"),
		VerificationStatus: continuumtypes.TargetDomainStatusUnreachable,
	}

	props := domain.Properties()

	a.Equal("domain1", props.Get("ID"))
	a.Equal("app.example.com", props.Get("DomainName"))
	a.Equal("UNREACHABLE", props.Get("VerificationStatus"))
	a.Equal("app.example.com", domain.String())

	a.Equal("domain1", (&ContinuumTargetDomain{ID: ptr.String("domain1")}).String())
	a.Equal("", (&ContinuumTargetDomain{}).String())
}

func Test_Mock_ContinuumTargetDomain_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteTargetDomain(gomock.Any(), gomock.Eq(&continuum.DeleteTargetDomainInput{
			TargetDomainId: ptr.String("domain1"),
		})).
		Return(&continuum.DeleteTargetDomainOutput{TargetDomainId: ptr.String("domain1")}, nil)

	domain := &ContinuumTargetDomain{
		svc: mockSvc,
		ID:  ptr.String("domain1"),
	}

	a.Nil(domain.Remove(context.TODO()))
}

func Test_Mock_ContinuumTargetDomain_RemoveNotFound(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteTargetDomain(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("DeleteTargetDomain"))

	domain := &ContinuumTargetDomain{
		svc: mockSvc,
		ID:  ptr.String("domain1"),
	}

	assert.Nil(t, domain.Remove(context.TODO()))
}

func Test_Mock_ContinuumTargetDomain_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testContinuumConflict("DeleteTargetDomain"),
		testContinuumAccessDenied("DeleteTargetDomain"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				DeleteTargetDomain(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			domain := &ContinuumTargetDomain{
				svc: mockSvc,
				ID:  ptr.String("domain1"),
			}

			err := domain.Remove(context.TODO())
			assert.ErrorIs(t, err, deleteErr)
			assertContinuumPlainError(t, err)
		})
	}
}
